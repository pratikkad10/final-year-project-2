import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { publicPinLimiter, publicShareLimiter } from '../../middleware/rateLimit';
import { ForbiddenError } from '../../utils/errors';
import {
  buildPublicShareCookieName,
  getPublicProjectDocumentPdfBuffer,
  getPublicProjectDossier,
  previewProjectInvite,
  resolvePublicProjectBySlug,
  verifyPublicProjectPin,
} from '../research/share.service';
import {
  buildPublicReportData,
  csvReport,
  docxReportBuffer,
  reportFileName,
  streamPdfReport,
} from '../reports/report.service';

export const publicProjectsRouter = Router();
publicProjectsRouter.use(publicShareLimiter);

const slugParamSchema = z.object({
  slug: z.string().trim().min(10).max(160),
});

publicProjectsRouter.get(
  '/invites/:token',
  validate(z.object({ token: z.string().trim().min(10).max(200) }), 'params'),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await previewProjectInvite(req.params.token));
  }),
);

publicProjectsRouter.get(
  '/:slug',
  validate(slugParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookieName = buildPublicShareCookieName(req.params.slug);
    const cookieToken = typeof req.cookies?.[cookieName] === 'string' ? req.cookies[cookieName] : undefined;
    res.json(await getPublicProjectDossier(req.params.slug, cookieToken));
  }),
);

publicProjectsRouter.post(
  '/:slug/unlock',
  publicPinLimiter,
  validate(slugParamSchema, 'params'),
  validate(z.object({ pin: z.string().trim().min(4).max(20) })),
  asyncHandler(async (req, res) => {
    const { cookieName, cookieValue } = await verifyPublicProjectPin(req.params.slug, req.body.pin);
    res.cookie(cookieName, cookieValue, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.COOKIE_SECURE,
      path: '/api/public/projects',
      maxAge: 12 * 60 * 60 * 1000,
    });
    res.json({ unlocked: true });
  }),
);

publicProjectsRouter.get(
  '/:slug/export',
  validate(slugParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'pdf').toLowerCase();
    if (!['pdf', 'docx', 'csv'].includes(format)) {
      res.status(400).json({ error: { code: 'INVALID_FORMAT', message: 'format must be pdf, docx or csv' } });
      return;
    }

    const cookieName = buildPublicShareCookieName(req.params.slug);
    const cookieToken = typeof req.cookies?.[cookieName] === 'string' ? req.cookies[cookieName] : undefined;
    const resolved = await resolvePublicProjectBySlug(req.params.slug, cookieToken);
    if (resolved.locked) throw new ForbiddenError('Passcode required');
    if (!resolved.project.publicAllowExport) {
      throw new ForbiddenError('Report export is disabled for this shared link');
    }

    const data = await buildPublicReportData(resolved.project.id);
    const safeName = reportFileName(data.project.name);
    res.setHeader('Cache-Control', 'no-store');

    if (format === 'pdf') {
      streamPdfReport(res, data, safeName);
      return;
    }
    if (format === 'docx') {
      const buffer = await docxReportBuffer(data);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.docx"`);
      res.send(buffer);
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}-citations.csv"`);
    res.send(csvReport(data));
  }),
);

publicProjectsRouter.get(
  '/:slug/documents/:documentId/download',
  validate(z.object({ slug: z.string().trim().min(10).max(160), documentId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const cookieName = buildPublicShareCookieName(req.params.slug);
    const cookieToken = typeof req.cookies?.[cookieName] === 'string' ? req.cookies[cookieName] : undefined;
    const { buffer, fileName } = await getPublicProjectDocumentPdfBuffer(
      req.params.slug,
      req.params.documentId,
      cookieToken,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/["\r\n]/g, '')}"`);
    res.send(buffer);
  }),
);
