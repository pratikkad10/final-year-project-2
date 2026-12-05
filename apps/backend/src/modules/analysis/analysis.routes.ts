import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler, getPagination } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { aiLimiter } from '../../middleware/rateLimit';
import { auditFromRequest } from '../../services/audit.service';
import {
  analysePrecedents,
  analysisOverview,
  clearComparisons,
  compareDocuments,
  deleteComparison,
  extractEntities,
  extractTimeline,
  generateSummary,
  getComparison,
  getEntities,
  getPrecedents,
  getTimeline,
  listComparisons,
  streamComparison,
  streamSummary,
} from './analysis.service';

export const analysisRouter = Router();
analysisRouter.use(authenticate, requireVerified);

const summarySchema = z.object({
  documentId: z.string().uuid(),
  refresh: z.boolean().optional().default(false),
});

const compareSchema = z.object({
  documentIds: z.array(z.string().uuid()).min(2).max(4),
  focus: z.string().trim().max(500).optional(),
});

const documentSchema = z.object({ documentId: z.string().uuid() });
const comparisonIdSchema = z.object({ id: z.string().uuid() });

async function pipeAnalysisSse(
  req: Request,
  res: Response,
  run: (emit: (event: string, data: Record<string, unknown>) => void, signal: AbortSignal) => Promise<void>,
) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const controller = new AbortController();
  let closed = false;
  req.on('close', () => {
    closed = true;
    controller.abort();
  });

  const emit = (event: string, data: Record<string, unknown>) => {
    if (!closed) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    emit('start', {});
    await run(emit, controller.signal);
  } catch (err) {
    if (!controller.signal.aborted) {
      const message = err instanceof Error ? err.message : 'Analysis streaming failed';
      emit('error', { message });
    }
  } finally {
    res.end();
  }
}

analysisRouter.post(
  '/summary/stream',
  aiLimiter,
  validate(summarySchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await pipeAnalysisSse(req, res, async (emit, signal) => {
      await streamSummary(user.id, req.body.documentId, req.body.refresh, emit, signal);
      await auditFromRequest(req, 'analysis.summary_generated', 'Document', req.body.documentId);
    });
  }),
);

analysisRouter.post(
  '/summary',
  aiLimiter,
  validate(summarySchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const summary = await generateSummary(user.id, req.body.documentId, req.body.refresh);
    await auditFromRequest(req, 'analysis.summary_generated', 'Document', req.body.documentId);
    res.json(summary);
  }),
);

analysisRouter.get(
  '/summary/:documentId',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await generateSummary(user.id, req.params.documentId, false));
  }),
);

analysisRouter.post(
  '/compare/stream',
  aiLimiter,
  validate(compareSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await pipeAnalysisSse(req, res, async (emit, signal) => {
      const result = await streamComparison(user.id, req.body.documentIds, req.body.focus, emit, signal);
      await auditFromRequest(req, 'analysis.comparison_generated', 'JudgmentComparison', result.id);
    });
  }),
);

analysisRouter.post(
  '/compare',
  aiLimiter,
  validate(compareSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await compareDocuments(user.id, req.body.documentIds, req.body.focus);
    await auditFromRequest(req, 'analysis.comparison_generated', 'JudgmentComparison', result.id);
    res.json(result);
  }),
);

analysisRouter.get(
  '/comparisons',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const pagination = getPagination(req.query as Record<string, unknown>);
    const query = typeof req.query.query === 'string' ? req.query.query : undefined;
    res.json(await listComparisons(user.id, { ...pagination, query }));
  }),
);

analysisRouter.get(
  '/comparisons/:id',
  validate(comparisonIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getComparison(user.id, req.params.id));
  }),
);

analysisRouter.delete(
  '/comparisons/:id',
  validate(comparisonIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await deleteComparison(user.id, req.params.id);
    await auditFromRequest(req, 'analysis.comparison_deleted', 'JudgmentComparison', req.params.id);
    res.status(204).end();
  }),
);

analysisRouter.delete(
  '/comparisons',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await clearComparisons(user.id);
    await auditFromRequest(req, 'analysis.comparisons_cleared', 'JudgmentComparison');
    res.json(result);
  }),
);

analysisRouter.post(
  '/entities',
  aiLimiter,
  validate(documentSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await extractEntities(user.id, req.body.documentId));
  }),
);

analysisRouter.get(
  '/entities/:documentId',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getEntities(user.id, req.params.documentId));
  }),
);

analysisRouter.post(
  '/timeline',
  aiLimiter,
  validate(documentSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await extractTimeline(user.id, req.body.documentId));
  }),
);

analysisRouter.get(
  '/timeline/:documentId',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getTimeline(user.id, req.params.documentId));
  }),
);

analysisRouter.post(
  '/precedents',
  aiLimiter,
  validate(documentSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await analysePrecedents(user.id, req.body.documentId));
  }),
);

analysisRouter.get(
  '/precedents/:documentId',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getPrecedents(user.id, req.params.documentId));
  }),
);

analysisRouter.get(
  '/overview/:documentId',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await analysisOverview(user.id, req.params.documentId));
  }),
);
