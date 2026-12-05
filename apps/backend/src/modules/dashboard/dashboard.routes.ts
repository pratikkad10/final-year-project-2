import { Router } from 'express';
import { asyncHandler } from '../../utils/http';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { getDashboard } from './dashboard.service';

export const dashboardRouter = Router();
dashboardRouter.use(authenticate, requireVerified);

dashboardRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getDashboard(user.id));
  }),
);
