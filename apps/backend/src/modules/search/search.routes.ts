import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { asyncHandler, getPagination, paginated } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { aiLimiter } from '../../middleware/rateLimit';
import {
  assertOwnedLibraryDocuments,
  enrichContextNeighbors,
  hybridRetrieve,
  type RetrievalMode,
} from '../../services/retrieval.service';
import { sanitizeReadableResponse, verifyStoredChunkIds } from '../../services/citation.service';
import { NO_EVIDENCE_ANSWER, streamGroundedAnswer } from '../../services/rag.service';
import { assertTokenBudget, logAIUsage } from '../../services/usage.service';
import { auditFromRequest } from '../../services/audit.service';

export const searchRouter = Router();
searchRouter.use(authenticate, requireVerified);

const searchSchema = z.object({
  query: z.string().trim().min(2, 'Enter at least 2 characters').max(500),
  mode: z.enum(['hybrid', 'semantic', 'keyword']).default('hybrid'),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
  court: z.string().trim().max(200).optional(),
  judge: z.string().trim().max(120).optional(),
  provision: z.string().trim().max(120).optional(),
  tags: z.array(z.string().trim().max(60)).max(10).optional(),
  decisionFrom: z.string().optional(),
  decisionTo: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  page: z.coerce.number().int().min(1).default(1),
});

searchRouter.post(
  '/',
  aiLimiter,
  validate(searchSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const body = req.body as z.infer<typeof searchSchema>;

    if (body.documentIds?.length) {
      await assertOwnedLibraryDocuments(user.id, body.documentIds);
    }

    const startedAt = Date.now();
    const result = await hybridRetrieve({
      userId: user.id,
      query: body.query,
      documentIds: body.documentIds,
      mode: body.mode as RetrievalMode,
      limit: Math.min(body.limit * body.page, 50),
      filters: {
        court: body.court,
        judge: body.judge,
        provision: body.provision,
        tagNames: body.tags,
        decisionFrom: body.decisionFrom ? new Date(body.decisionFrom) : undefined,
        decisionTo: body.decisionTo ? new Date(body.decisionTo) : undefined,
      },
    });

    const start = (body.page - 1) * body.limit;
    const pageItems = result.chunks.slice(start, start + body.limit);

    const documents = await prisma.document.findMany({
      where: { id: { in: Array.from(new Set(pageItems.map((c) => c.documentId))) }, ownerId: user.id },
      select: { id: true, title: true, pageCount: true, status: true },
    });
    const docMap = new Map(documents.map((d) => [d.id, d]));

    const searchRecord = await prisma.searchQuery.create({
      data: {
        userId: user.id,
        query: body.query,
        mode: body.mode,
        filters: {
          court: body.court,
          judge: body.judge,
          provision: body.provision,
          tags: body.tags,
          documentIds: body.documentIds,
        } as never,
        resultCount: result.chunks.length,
      },
    });

    if (result.denseUsed) {
      await logAIUsage({
        userId: user.id,
        kind: 'SEARCH',
        provider: 'embedding',
        model: result.embeddingModel ?? 'unknown',
        latencyMs: Date.now() - startedAt,
        success: true,
      });
    }

    res.json({
      searchId: searchRecord.id,
      query: body.query,
      mode: body.mode,
      results: pageItems.map((chunk) => ({
        chunkId: chunk.id,
        documentId: chunk.documentId,
        documentTitle: chunk.documentTitle,
        court: chunk.court,
        caseNumber: chunk.caseNumber,
        decisionDate: chunk.decisionDate,
        pageNumber: chunk.pageNumber,
        paragraphNumber: chunk.paragraphNumber,
        excerpt: chunk.text,
        score: chunk.score,
        denseRank: chunk.denseRank ?? null,
        keywordRank: chunk.keywordRank ?? null,
        phraseRank: chunk.phraseRank ?? null,
        pageCount: docMap.get(chunk.documentId)?.pageCount ?? null,
      })),
      pagination: {
        page: body.page,
        limit: body.limit,
        total: result.chunks.length,
        totalPages: Math.ceil(result.chunks.length / body.limit),
        hasNext: start + body.limit < result.chunks.length,
        hasPrev: body.page > 1,
      },
      retrieval: {
        denseUsed: result.denseUsed,
        keywordUsed: result.keywordUsed,
        phraseUsed: result.phraseUsed,
        notes: result.notes,
      },
    });
  }),
);

const searchAnswerSchema = searchSchema.extend({
  query: z.string().trim().min(3, 'Enter at least 3 characters').max(1000),
});

const promoteToChatSchema = z.object({
  query: z.string().trim().min(2).max(4000),
  answer: z.string().trim().min(1).max(20000),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
  citationChunkIds: z.array(z.string().uuid()).max(20).optional(),
});

searchRouter.post(
  '/answer',
  aiLimiter,
  validate(searchAnswerSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const body = req.body as z.infer<typeof searchAnswerSchema>;

    await assertTokenBudget(user.id);
    if (body.documentIds?.length) {
      await assertOwnedLibraryDocuments(user.id, body.documentIds);
    }

    const retrieval = await hybridRetrieve({
      userId: user.id,
      query: body.query,
      documentIds: body.documentIds,
      mode: body.mode as RetrievalMode,
      limit: env.AI_MAX_CONTEXT_CHUNKS,
      allowBroadDocumentSampling: false,
      filters: {
        court: body.court,
        judge: body.judge,
        provision: body.provision,
        tagNames: body.tags,
        decisionFrom: body.decisionFrom ? new Date(body.decisionFrom) : undefined,
        decisionTo: body.decisionTo ? new Date(body.decisionTo) : undefined,
      },
    });
    const chunks = await enrichContextNeighbors(
      user.id,
      retrieval.chunks,
      env.AI_MAX_CONTEXT_CHUNKS,
    );

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    try {
      send('start', { query: body.query });
      if (chunks.length === 0) {
        send('done', {
          content: NO_EVIDENCE_ANSWER,
          citations: [],
          insufficientEvidence: true,
          evidenceQuality: 'insufficient',
          retrieval: {
            denseUsed: retrieval.denseUsed,
            keywordUsed: retrieval.keywordUsed,
            phraseUsed: retrieval.phraseUsed,
            used: 0,
            notes: retrieval.notes,
          },
          rejectedCitationCount: 0,
          usedDocumentIds: [],
        });
        return;
      }

      const scope =
        body.documentIds?.length === 1
          ? 'document'
          : body.documentIds && body.documentIds.length > 1
            ? 'multi'
            : 'library';

      const result = await streamGroundedAnswer({
        userId: user.id,
        question: body.query,
        chunks,
        scope,
        usageKind: 'SEARCH',
        onToken: (text) => {
          if (!closed) send('token', { text });
        },
      });

      const usedDocumentIds = Array.from(
        new Set(result.citations.map((c) => c.documentId)),
      );

      send('done', {
        content: result.content,
        citations: result.citations,
        insufficientEvidence: result.insufficientEvidence,
        evidenceQuality: result.evidenceQuality,
        retrieval: {
          denseUsed: retrieval.denseUsed,
          keywordUsed: retrieval.keywordUsed,
          phraseUsed: retrieval.phraseUsed,
          used: chunks.length,
          notes: retrieval.notes,
        },
        rejectedCitationCount: result.rejectedCitationCount,
        usedDocumentIds,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not synthesize an answer for this search';
      send('error', { message });
    } finally {
      res.end();
    }
  }),
);

searchRouter.post(
  '/promote-to-chat',
  validate(promoteToChatSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const body = req.body as z.infer<typeof promoteToChatSchema>;

    const docIds = body.documentIds?.length ? Array.from(new Set(body.documentIds)) : [];
    if (docIds.length > 0) {
      await assertOwnedLibraryDocuments(user.id, docIds);
    }

    const verifiedCitations = body.citationChunkIds?.length
      ? await verifyStoredChunkIds(body.citationChunkIds, user.id)
      : [];
    const cleanAnswer = sanitizeReadableResponse(body.answer) || NO_EVIDENCE_ANSWER;

    const session = await prisma.$transaction(async (tx) => {
      const created = await tx.chatSession.create({
        data: {
          ownerId: user.id,
          title: body.query.slice(0, 90),
          documents: docIds.length
            ? { create: docIds.map((documentId) => ({ documentId })) }
            : undefined,
        },
      });
      await tx.chatMessage.create({
        data: {
          sessionId: created.id,
          role: 'USER',
          content: body.query,
          status: 'COMPLETE',
        },
      });
      const assistantMessage = await tx.chatMessage.create({
        data: {
          sessionId: created.id,
          role: 'ASSISTANT',
          content: cleanAnswer,
          status: 'COMPLETE',
        },
      });
      if (verifiedCitations.length > 0) {
        await tx.messageCitation.createMany({
          data: verifiedCitations.map((c) => ({
            messageId: assistantMessage.id,
            chunkId: c.chunkId,
            documentId: c.documentId,
            pageNumber: c.pageNumber,
            paragraphNumber: c.paragraphNumber,
            excerpt: c.excerpt.slice(0, 2000),
            verified: true,
            rank: c.rank,
          })),
        });
      }
      return created;
    });

    await auditFromRequest(req, 'chat.session_created', 'ChatSession', session.id);
    res.status(201).json({ id: session.id });
  }),
);

searchRouter.get(
  '/history',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const { page, limit, skip, take } = getPagination(req.query as Record<string, unknown>);
    const [items, total] = await Promise.all([
      prisma.searchQuery.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.searchQuery.count({ where: { userId: user.id } }),
    ]);
    res.json(paginated(items, total, page, limit));
  }),
);

searchRouter.delete(
  '/history/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await prisma.searchQuery.deleteMany({ where: { id: req.params.id, userId: user.id } });
    res.status(204).end();
  }),
);

searchRouter.delete(
  '/history',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await prisma.searchQuery.deleteMany({ where: { userId: user.id } });
    res.json({ deleted: result.count });
  }),
);

searchRouter.get(
  '/facets',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const [courts, tags, judges] = await Promise.all([
      prisma.$queryRaw<Array<{ court: string; count: bigint }>>`
        SELECT m.court, COUNT(*)::bigint AS count
        FROM "DocumentMetadata" m
        JOIN "Document" d ON d.id = m."documentId"
        WHERE d."ownerId" = ${user.id}::uuid AND d."scope" = 'LIBRARY'::"DocumentScope" AND d."deletedAt" IS NULL AND m.court IS NOT NULL
        GROUP BY m.court
        ORDER BY count DESC
        LIMIT 20
      `,
      prisma.tag.findMany({
        where: { ownerId: user.id },
        select: {
          id: true,
          name: true,
          _count: { select: { documents: { where: { document: { scope: 'LIBRARY', deletedAt: null } } } } },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.$queryRaw<Array<{ judge: string; count: bigint }>>`
        SELECT j AS judge, COUNT(*)::bigint AS count
        FROM "DocumentMetadata" m
        JOIN "Document" d ON d.id = m."documentId"
        CROSS JOIN LATERAL unnest(m.judges) AS j
        WHERE d."ownerId" = ${user.id}::uuid AND d."scope" = 'LIBRARY'::"DocumentScope" AND d."deletedAt" IS NULL
        GROUP BY j
        ORDER BY count DESC
        LIMIT 20
      `,
    ]);

    res.json({
      courts: courts.map((c) => ({ value: c.court, count: Number(c.count) })),
      judges: judges.map((j) => ({ value: j.judge, count: Number(j.count) })),
      tags: tags.map((t) => ({ id: t.id, value: t.name, count: t._count.documents })),
    });
  }),
);
