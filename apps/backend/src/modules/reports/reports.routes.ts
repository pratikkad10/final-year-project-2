import { Router } from 'express';
import { asyncHandler } from '../../utils/http';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { auditFromRequest } from '../../services/audit.service';
import { buildReportData, csvReport, docxReportBuffer, reportFileName, streamPdfReport } from './report.service';

export const reportsRouter = Router();
reportsRouter.use(authenticate, requireVerified);

reportsRouter.get(
  '/projects/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const format = String(req.query.format ?? 'pdf').toLowerCase();
    if (!['pdf', 'docx', 'csv'].includes(format)) {
      res.status(400).json({ error: { code: 'INVALID_FORMAT', message: 'format must be pdf, docx or csv' } });
      return;
    }

    const data = await buildReportData(user.id, req.params.id);
    const safeName = reportFileName(data.project.name);
    await auditFromRequest(req, 'report.exported', 'ResearchProject', req.params.id, { format });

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
