import { Router } from 'express';
import { asyncHandler, getPagination, paginated } from '../../utils/http';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { prisma } from '../../config/prisma';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate, requireVerified);

notificationsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const { page, limit, skip, take } = getPagination(req.query as Record<string, unknown>, 30);
    const unreadOnly = req.query.unread === 'true';
    const where = { userId: user.id, ...(unreadOnly ? { readAt: null } : {}) };
    const [items, total, unread] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    res.json({ ...paginated(items, total, page, limit), unread });
  }),
);

notificationsRouter.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const count = await prisma.notification.count({ where: { userId: user.id, readAt: null } });
    res.json({ unread: count });
  }),
);

notificationsRouter.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await prisma.notification.updateMany({
      where: { id: req.params.id, userId: user.id },
      data: { readAt: new Date() },
    });
    res.json({ success: true });
  }),
);

notificationsRouter.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await prisma.notification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ updated: result.count });
  }),
);

notificationsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await prisma.notification.deleteMany({ where: { id: req.params.id, userId: user.id } });
    res.status(204).end();
  }),
);
