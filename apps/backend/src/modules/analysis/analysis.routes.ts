import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser } from '../../middleware/auth';
import { aiLimiter } from '../../middleware/rateLimit';
import { auditFromRequest } from '../../services/audit.service';
import {
  analysePrecedents,
  analysisOverview,
  compareDocuments,
  extractEntities,
  extractTimeline,
  generateSummary,
  getEntities,
  getPrecedents,
  getTimeline,
} from './analysis.service';

export const analysisRouter = Router();
analysisRouter.use(authenticate);

const summarySchema = z.object({
  documentId: z.string().uuid(),
  refresh: z.boolean().optional().default(false),
});

const compareSchema = z.object({
  documentIds: z.array(z.string().uuid()).min(2).max(4),
  focus: z.string().trim().max(500).optional(),
});

const documentSchema = z.object({ documentId: z.string().uuid() });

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
  '/compare',
  aiLimiter,
  validate(compareSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await compareDocuments(user.id, req.body.documentIds, req.body.focus);
    await auditFromRequest(req, 'analysis.comparison_generated', 'Document', req.body.documentIds.join(','));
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
