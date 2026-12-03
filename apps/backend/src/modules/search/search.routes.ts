import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler, getPagination, paginated } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser } from '../../middleware/auth';
import { aiLimiter } from '../../middleware/rateLimit';
import { hybridRetrieve, assertOwnedDocuments, type RetrievalMode } from '../../services/retrieval.service';
import { logAIUsage } from '../../services/usage.service';

export const searchRouter = Router();
searchRouter.use(authenticate);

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
      await assertOwnedDocuments(user.id, body.documentIds);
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
        WHERE d."ownerId" = ${user.id}::uuid AND d."deletedAt" IS NULL AND m.court IS NOT NULL
        GROUP BY m.court
        ORDER BY count DESC
        LIMIT 20
      `,
      prisma.tag.findMany({
        where: { ownerId: user.id },
        select: { id: true, name: true, _count: { select: { documents: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.$queryRaw<Array<{ judge: string; count: bigint }>>`
        SELECT j AS judge, COUNT(*)::bigint AS count
        FROM "DocumentMetadata" m
        JOIN "Document" d ON d.id = m."documentId"
        CROSS JOIN LATERAL unnest(m.judges) AS j
        WHERE d."ownerId" = ${user.id}::uuid AND d."deletedAt" IS NULL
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
