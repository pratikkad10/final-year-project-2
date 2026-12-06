import { Worker, type Job } from 'bullmq';
import type { JobStage } from '@prisma/client';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { PROCESSING_QUEUE, redisConnectionOptions } from '../services/queue.service';
import { aiClient } from '../services/aiClient.service';
import { getObjectBuffer } from '../services/storage.service';
import { markDocumentFailed, markDocumentProcessed } from '../modules/documents/documents.service';
import { extractEntities, extractTimeline } from '../modules/analysis/analysis.service';
import type { ChunkResult } from '../services/ai.types';

interface JobData {
  documentId: string;
  processingJobId: string;
  cancelRequested?: boolean;
}

class CancelledError extends Error {
  constructor() {
    super('Processing cancelled');
    this.name = 'CancelledError';
  }
}

async function logStage(
  processingJobId: string,
  stage: JobStage,
  progress: number,
  message: string,
  level: 'info' | 'warn' | 'error' = 'info',
  detail?: Record<string, unknown>,
) {
  await prisma.$transaction([
    prisma.documentProcessingJob.update({
      where: { id: processingJobId },
      data: { stage, progress },
    }),
    prisma.processingLog.create({
      data: { jobId: processingJobId, level, message, detail: (detail ?? undefined) as never },
    }),
  ]);
}

async function assertNotCancelled(data: JobData) {
  if (data.cancelRequested) throw new CancelledError();
  const row = await prisma.documentProcessingJob.findUnique({
    where: { id: data.processingJobId },
    select: { status: true },
  });
  if (row?.status === 'CANCELLED') throw new CancelledError();
}

function vectorLiteral(vector: number[]): string {
  return `[${vector.map((v) => (Number.isFinite(v) ? v.toFixed(8) : '0')).join(',')}]`;
}

async function persistChunks(
  documentId: string,
  chunks: ChunkResult[],
  embeddings: { vectors: number[][]; model: string; dimensions: number } | null,
) {
  await prisma.documentChunk.deleteMany({ where: { documentId } });

  for (const chunk of chunks) {
    const created = await prisma.documentChunk.create({
      data: {
        documentId,
        pageNumber: chunk.pageNumber,
        paragraphIndex: chunk.paragraphIndex,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        charCount: chunk.charCount,
        tokenCount: chunk.tokenCount,
        embeddingModel: embeddings?.model ?? null,
        embeddingDimensions: embeddings?.dimensions ?? null,
        embeddingCreatedAt: embeddings ? new Date() : null,
      },
      select: { id: true },
    });
    if (embeddings) {
      const vector = embeddings.vectors[chunk.chunkIndex];
      if (!vector) throw new Error('Missing embedding for a passage');
      await prisma.$executeRawUnsafe(
        'UPDATE "DocumentChunk" SET embedding = $1::vector WHERE id = $2::uuid',
        vectorLiteral(vector),
        created.id,
      );
    }
  }
}

export function createProcessingWorker() {
  const worker = new Worker<JobData>(
    PROCESSING_QUEUE,
    async (job: Job<JobData>) => {
      const { documentId, processingJobId } = job.data;
      const document = await prisma.document.findUnique({ where: { id: documentId } });
      if (!document || document.deletedAt) {
        logger.warn({ documentId }, 'Skipping processing for missing document');
        return;
      }

      await prisma.documentProcessingJob.update({
        where: { id: processingJobId },
        data: { status: 'ACTIVE', startedAt: new Date(), attempts: job.attemptsMade + 1 },
      });
      await prisma.document.update({
        where: { id: documentId },
        data: { status: 'PROCESSING', processingError: null },
      });

      try {
        await assertNotCancelled(job.data);
        await logStage(processingJobId, 'VALIDATION', 5, 'Downloading stored PDF');
        const buffer = await getObjectBuffer(document.storageKey);

        await assertNotCancelled(job.data);
        await logStage(processingJobId, 'EXTRACTION', 12, 'Extracting page text');
        const extraction = await aiClient.extractPdf(buffer, document.originalFileName);
        if (extraction.encrypted) {
          throw new Error('The PDF is password protected. Remove the password and upload it again.');
        }

        await prisma.document.update({
          where: { id: documentId },
          data: { pageCount: extraction.pageCount },
        });

        await logStage(processingJobId, 'PAGE_MAPPING', 30, 'Mapping extracted text to pages', 'info', {
          pages: extraction.pages.length,
        });
        await prisma.documentPage.deleteMany({ where: { documentId } });
        if (extraction.pages.length > 0) {
          await prisma.documentPage.createMany({
            data: extraction.pages.map((p) => ({
              documentId,
              pageNumber: p.pageNumber,
              text: p.text,
              charCount: p.charCount,
              needsOcr: p.needsOcr,
            })),
          });
        }

        if (extraction.scanned) {
          await prisma.documentProcessingJob.update({
            where: { id: processingJobId },
            data: {
              status: 'FAILED',
              stage: 'OCR',
              progress: 35,
              error: 'Scanned PDF detected: OCR is required',
              finishedAt: new Date(),
              logs: {
                create: {
                  level: 'warn',
                  message:
                    'No extractable text found on any page. Enable OCR (OCR_ENABLED=true with an OCR provider) and retry.',
                },
              },
            },
          });
          await prisma.document.update({
            where: { id: documentId },
            data: {
              status: 'OCR_REQUIRED',
              processingError:
                'This looks like a scanned judgment. OCR is not enabled on this deployment, so no text could be extracted.',
            },
          });
          return;
        }

        await assertNotCancelled(job.data);
        await logStage(processingJobId, 'CLEANING', 42, 'Cleaning extracted text');
        const cleanedPages = extraction.pages
          .filter((p) => p.text.trim().length > 0)
          .map((p) => ({ pageNumber: p.pageNumber, text: p.text }));

        if (cleanedPages.length === 0) {
          throw new Error('No readable text could be extracted from this PDF');
        }

        await logStage(processingJobId, 'PARAGRAPH_MAPPING', 50, 'Detecting paragraphs');
        const chunking = await aiClient.chunk(cleanedPages, { chunkSize: 1200, overlap: 150 });
        if (chunking.chunks.length === 0) {
          throw new Error('The document could not be divided into searchable passages');
        }

        await assertNotCancelled(job.data);
        await logStage(processingJobId, 'METADATA', 60, 'Extracting legal metadata');
        const fullText = cleanedPages.map((p) => p.text).join('\n\n');
        let guessedMetadata: Awaited<ReturnType<typeof aiClient.extractMetadata>> | null = null;
        try {
          guessedMetadata = await aiClient.extractMetadata(fullText.slice(0, 60000));
        } catch (err) {
          logger.warn({ err, documentId }, 'Metadata extraction failed; continuing without it');
        }

        await assertNotCancelled(job.data);
        await logStage(processingJobId, 'CHUNKING', 70, `Created ${chunking.chunks.length} passages`);

        await assertNotCancelled(job.data);
        await logStage(processingJobId, 'EMBEDDING', 78, 'Generating embeddings with the configured provider');
        let embeddings: { vectors: number[][]; model: string; dimensions: number } | null = null;
        const EMBED_BATCH = 32;
        const vectors: number[][] = [];
        let model: string | null = null;
        let dimensions: number | null = null;
        for (let i = 0; i < chunking.chunks.length; i += EMBED_BATCH) {
          const batch = chunking.chunks.slice(i, i + EMBED_BATCH);
          const result = await aiClient.embed(
            batch.map((c) => c.text),
            'document',
          );
          if (result.vectors.length !== batch.length) {
            throw new Error('Embedding provider returned a mismatched number of vectors');
          }
          for (const v of result.vectors) {
            if (v.length !== result.dimensions) {
              throw new Error('Embedding provider returned inconsistent vector dimensions');
            }
            if (v.length !== 1536) {
              throw new Error(
                `Embedding model returned ${v.length} dimensions but the vector index expects 1536. Configure a 1536-dimension embedding model.`,
              );
            }
          }
          if (model && model !== result.model) {
            throw new Error('Embedding model changed during processing; refusing to mix incompatible vectors');
          }
          if (dimensions !== null && dimensions !== result.dimensions) {
            throw new Error('Embedding dimensions changed during processing');
          }
          model = result.model;
          dimensions = result.dimensions;
          vectors.push(...result.vectors);
          const progress = 78 + Math.round(((i + batch.length) / chunking.chunks.length) * 16);
          await prisma.documentProcessingJob.update({
            where: { id: processingJobId },
            data: { progress: Math.min(progress, 94) },
          });
        }
        if (model && dimensions) embeddings = { vectors, model, dimensions };

        await assertNotCancelled(job.data);
        await logStage(processingJobId, 'INDEXING', 96, 'Storing passages and vector index entries');
        await persistChunks(documentId, chunking.chunks, embeddings);

        if (guessedMetadata) {
          const existingMetadata = await prisma.documentMetadata.findUnique({ where: { documentId } });
          const data = {
            court: guessedMetadata.court ?? existingMetadata?.court ?? null,
            caseNumber: guessedMetadata.caseNumber ?? existingMetadata?.caseNumber ?? null,
            decisionDate: guessedMetadata.decisionDate
              ? new Date(guessedMetadata.decisionDate)
              : existingMetadata?.decisionDate ?? null,
            judges: guessedMetadata.judges.length ? guessedMetadata.judges : existingMetadata?.judges ?? [],
            petitioners: guessedMetadata.petitioners.length
              ? guessedMetadata.petitioners
              : existingMetadata?.petitioners ?? [],
            respondents: guessedMetadata.respondents.length
              ? guessedMetadata.respondents
              : existingMetadata?.respondents ?? [],
            advocates: guessedMetadata.advocates,
            acts: guessedMetadata.acts,
            sections: guessedMetadata.sections,
            keywords: guessedMetadata.keywords,
            extractionProvider: 'regex-legal-metadata',
          };
          await prisma.documentMetadata.upsert({
            where: { documentId },
            create: { documentId, ...data },
            update: data,
          });

          const caseTitle = guessedMetadata.title?.trim() || document.title;
          const doc = await prisma.document.findUnique({ where: { id: documentId } });
          const looksLikeFilename = doc?.title === doc?.originalFileName.replace(/\.pdf$/i, '');
          const caseRecord = doc?.caseId
            ? await prisma.case.update({
                where: { id: doc.caseId },
                data: {
                  title: caseTitle,
                  courtName: data.court,
                  caseNumber: data.caseNumber,
                  decisionDate: data.decisionDate,
                  judges: data.judges,
                  parties: [...data.petitioners, ...data.respondents],
                },
              })
            : await prisma.case.create({
                data: {
                  title: caseTitle,
                  courtName: data.court,
                  caseNumber: data.caseNumber,
                  decisionDate: data.decisionDate,
                  judges: data.judges,
                  parties: [...data.petitioners, ...data.respondents],
                },
              });
          await prisma.document.update({
            where: { id: documentId },
            data: {
              caseId: caseRecord.id,
              ...(looksLikeFilename && guessedMetadata.title ? { title: guessedMetadata.title.slice(0, 300) } : {}),
            },
          });
        }

        await prisma.documentProcessingJob.update({
          where: { id: processingJobId },
          data: {
            status: 'COMPLETED',
            stage: 'COMPLETE',
            progress: 100,
            error: null,
            finishedAt: new Date(),
            logs: {
              create: {
                level: 'info',
                message: `Processing complete: ${chunking.chunks.length} passages embedded`,
              },
            },
          },
        });
        await markDocumentProcessed(documentId);
        try {
          await extractEntities(document.ownerId, documentId);
        } catch (entityErr) {
          logger.warn({ err: entityErr, documentId }, 'Automatic entity extraction failed; continuing');
        }
        try {
          await extractTimeline(document.ownerId, documentId);
        } catch (timelineErr) {
          logger.warn({ err: timelineErr, documentId }, 'Automatic timeline extraction failed; continuing');
        }
        logger.info({ documentId, chunks: chunking.chunks.length }, 'Document processed');
      } catch (err) {
        if (err instanceof CancelledError) {
          logger.info({ documentId }, 'Processing cancelled');
          return;
        }
        const message = err instanceof Error ? err.message : 'Unknown processing error';
        const attempts = job.attemptsMade + 1;
        const maxAttempts = job.opts.attempts ?? 1;
        const willRetry = attempts < maxAttempts;

        await prisma.documentProcessingJob.update({
          where: { id: processingJobId },
          data: {
            status: 'FAILED',
            error: message.slice(0, 2000),
            attempts,
            finishedAt: willRetry ? null : new Date(),
            logs: {
              create: {
                level: 'error',
                message: willRetry
                  ? `Attempt ${attempts} failed, will retry: ${message}`
                  : `Processing failed: ${message}`,
              },
            },
          },
        });

        await prisma.document.update({
          where: { id: documentId },
          data: {
            status: willRetry ? 'QUEUED' : 'FAILED',
            processingError: message.slice(0, 2000),
          },
        });

        if (!willRetry) await markDocumentFailed(documentId, message);
        logger.error({ err, documentId, attempt: attempts, willRetry }, 'Processing attempt failed');
        if (willRetry) throw err;
      }
    },
    {
      connection: redisConnectionOptions(),
      prefix: `{${env.QUEUE_PREFIX}}`,
      concurrency: env.PROCESSING_CONCURRENCY,
      lockDuration: 10 * 60 * 1000,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'Processing job failed');
  });
  worker.on('error', (err) => logger.error({ err }, 'Worker error'));

  return worker;
}

/** Mark documents left in a transient state by a previous crash as failed. */
export async function recoverStaleJobs(): Promise<number> {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000);
  const stale = await prisma.document.findMany({
    where: { status: { in: ['PROCESSING', 'QUEUED'] }, updatedAt: { lt: cutoff }, deletedAt: null },
    select: { id: true },
  });
  for (const doc of stale) {
    await prisma.document.update({
      where: { id: doc.id },
      data: {
        status: 'FAILED',
        processingError: 'Processing was interrupted (worker restart). Retry processing to continue.',
      },
    });
    await prisma.documentProcessingJob.updateMany({
      where: { documentId: doc.id, status: { in: ['QUEUED', 'ACTIVE'] } },
      data: {
        status: 'FAILED',
        error: 'Interrupted by worker restart',
        finishedAt: new Date(),
      },
    });
  }
  return stale.length;
}

export interface BackgroundWorkerHandle {
  worker: Worker<JobData>;
  stop: () => Promise<void>;
}

/** Starts the BullMQ processing worker and periodic token/search cleanup loop. */
export async function startBackgroundWorker(): Promise<BackgroundWorkerHandle> {
  logger.info({ concurrency: env.PROCESSING_CONCURRENCY }, 'Starting document processing worker');

  const recovered = await recoverStaleJobs().catch((err) => {
    logger.warn({ err }, 'Stale job recovery check failed');
    return 0;
  });
  if (recovered > 0) logger.warn({ recovered }, 'Marked interrupted documents as failed');

  const worker = createProcessingWorker();

  const cleanup = async () => {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [tokens, searches] = await Promise.all([
      prisma.refreshToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: cutoff } }] },
      }),
      prisma.searchQuery.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) } } }),
    ]);
    logger.info({ tokens: tokens.count, searches: searches.count }, 'Scheduled cleanup complete');
  };

  await cleanup().catch((err) => logger.warn({ err }, 'Cleanup failed'));
  const interval = setInterval(() => {
    void cleanup().catch((err) => logger.warn({ err }, 'Cleanup failed'));
  }, 6 * 60 * 60 * 1000);
  interval.unref();

  return {
    worker,
    stop: async () => {
      clearInterval(interval);
      await worker.close();
    },
  };
}
