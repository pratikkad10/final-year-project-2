import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser, requireAdmin, requireVerified } from '../../middleware/auth';
import {
  adminRetryJob,
  adminStats,
  auditLogs,
  getSettings,
  listJobs,
  listUsers,
  providerStatus,
  systemHealth,
  testProvider,
  updateSetting,
  updateUser,
  usageStats,
} from './admin.service';

export const adminRouter = Router();
adminRouter.use(authenticate, requireVerified, requireAdmin());

adminRouter.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    res.json(await adminStats());
  }),
);

adminRouter.get(
  '/users',
  asyncHandler(async (req, res) => {
    res.json(await listUsers(req.query as Record<string, unknown>));
  }),
);

adminRouter.patch(
  '/users/:id',
  validate(
    z.object({
      role: z.enum(['USER', 'RESEARCHER', 'ADMIN', 'SUPER_ADMIN']).optional(),
      status: z.enum(['ACTIVE', 'SUSPENDED', 'PENDING', 'DEACTIVATED']).optional(),
      fullName: z.string().trim().min(2).max(120).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const actor = currentUser(req);
    res.json(await updateUser(actor, req.params.id, req.body));
  }),
);

adminRouter.get(
  '/jobs',
  asyncHandler(async (req, res) => {
    res.json(await listJobs(req.query as Record<string, unknown>));
  }),
);

adminRouter.post(
  '/jobs/:id/retry',
  asyncHandler(async (req, res) => {
    const actor = currentUser(req);
    res.json(await adminRetryJob(actor.id, req.params.id));
  }),
);

adminRouter.get(
  '/usage',
  asyncHandler(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
    res.json(await usageStats(days));
  }),
);

adminRouter.get(
  '/audit',
  asyncHandler(async (req, res) => {
    res.json(await auditLogs(req.query as Record<string, unknown>));
  }),
);

adminRouter.get(
  '/providers',
  asyncHandler(async (_req, res) => {
    res.json(await providerStatus());
  }),
);

adminRouter.post(
  '/providers/:kind/test',
  asyncHandler(async (req, res) => {
    const actor = currentUser(req);
    const kind = req.params.kind === 'embedding' ? 'embedding' : 'llm';
    res.json(await testProvider(actor.id, kind));
  }),
);

adminRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    res.json(await systemHealth());
  }),
);

adminRouter.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    res.json({ items: await getSettings() });
  }),
);

adminRouter.put(
  '/settings/:key',
  validate(z.object({ value: z.unknown() })),
  asyncHandler(async (req, res) => {
    const actor = currentUser(req);
    res.json(await updateSetting(actor.id, req.params.key, req.body.value));
  }),
);
