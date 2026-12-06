import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { env } from '../../config/env';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, can, currentUser, requireVerified } from '../../middleware/auth';
import { auditFromRequest } from '../../services/audit.service';
import { AppError, ValidationError } from '../../utils/errors';
import {
  archiveDocument,
  cancelDocumentProcessing,
  deleteDocument,
  downloadDocumentBuffer,
  getDocumentChunks,
  getDocumentDetail,
  getDocumentPages,
  getDocumentSignedUrl,
  getLibraryStats,
  listDocuments,
  retryProcessing,
  updateDocument,
  uploadDocument,
} from './documents.service';
import {
  chunkQuerySchema,
  documentIdSchema,
  documentScopeSchema,
  listDocumentsSchema,
  updateDocumentSchema,
} from './documents.schema';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadBytes, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.pdf' || (file.mimetype !== 'application/pdf' && file.mimetype !== 'application/octet-stream')) {
      cb(new ValidationError('Only PDF files are accepted'));
      return;
    }
    cb(null, true);
  },
});

export const documentsRouter = Router();
documentsRouter.use(authenticate, requireVerified);

function resolveUploadScope(req: { query: Record<string, unknown>; body?: Record<string, unknown> }) {
  const raw =
    typeof req.query.scope === 'string'
      ? req.query.scope
      : typeof req.body?.scope === 'string'
        ? req.body.scope
        : 'LIBRARY';
  const parsed = documentScopeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError('Invalid document scope');
  }
  return parsed.data;
}

documentsRouter.get(
  '/',
  validate(listDocumentsSchema, 'query'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await listDocuments(user.id, req.query as never));
  }),
);

documentsRouter.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getLibraryStats(user.id));
  }),
);

documentsRouter.post(
  '/',
  can('documents:write'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    if (!req.file) throw new ValidationError('No PDF file was uploaded');
    const scope = resolveUploadScope(req);
    const result = await uploadDocument(user.id, req.file, { scope });
    await auditFromRequest(req, 'document.uploaded', 'Document', result.document.id, {
      fileName: req.file.originalname,
      fileSize: req.file.size,
      scope,
    });
    res.status(201).json(result);
  }),
);

documentsRouter.post(
  '/bulk',
  can('documents:write'),
  upload.array('files', 10),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw new ValidationError('No PDF files were uploaded');
    const scope = resolveUploadScope(req);

    const uploaded: Array<{ id: string; title: string; fileName: string }> = [];
    const duplicates: Array<{ fileName: string; documentId?: string; title?: string; message: string }> = [];
    const failed: Array<{ fileName: string; message: string }> = [];

    for (const file of files) {
      try {
        const result = await uploadDocument(user.id, file, { scope });
        uploaded.push({ id: result.document.id, title: result.document.title, fileName: file.originalname });
      } catch (err) {
        if (err instanceof AppError && err.code === 'CONFLICT') {
          const details = err.details as { documentId?: string; title?: string } | undefined;
          duplicates.push({
            fileName: file.originalname,
            documentId: details?.documentId,
            title: details?.title,
            message: err.message,
          });
        } else {
          failed.push({ fileName: file.originalname, message: err instanceof Error ? err.message : 'Upload failed' });
        }
      }
    }

    await auditFromRequest(req, 'document.bulk_uploaded', 'Document', undefined, {
      uploaded: uploaded.length,
      duplicates: duplicates.length,
      failed: failed.length,
    });
    res.status(201).json({ uploaded, duplicates, failed, total: files.length });
  }),
);

documentsRouter.get(
  '/:id',
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getDocumentDetail(user.id, req.params.id));
  }),
);

documentsRouter.patch(
  '/:id',
  can('documents:write'),
  validate(documentIdSchema, 'params'),
  validate(updateDocumentSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await updateDocument(user.id, req.params.id, req.body);
    await auditFromRequest(req, 'document.updated', 'Document', req.params.id);
    res.json(result);
  }),
);

documentsRouter.delete(
  '/:id',
  can('documents:delete'),
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const permanent = req.query.permanent === 'true';
    const result = await deleteDocument(user.id, req.params.id, permanent);
    await auditFromRequest(req, permanent ? 'document.purged' : 'document.deleted', 'Document', req.params.id);
    res.json(result);
  }),
);

documentsRouter.post(
  '/:id/archive',
  can('documents:write'),
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await archiveDocument(user.id, req.params.id, true);
    await auditFromRequest(req, 'document.archived', 'Document', req.params.id);
    res.json(result);
  }),
);

documentsRouter.post(
  '/:id/unarchive',
  can('documents:write'),
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await archiveDocument(user.id, req.params.id, false);
    await auditFromRequest(req, 'document.unarchived', 'Document', req.params.id);
    res.json(result);
  }),
);

documentsRouter.post(
  '/:id/retry',
  can('documents:write'),
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await retryProcessing(user.id, req.params.id);
    await auditFromRequest(req, 'document.processing_retried', 'Document', req.params.id);
    res.json(result);
  }),
);

documentsRouter.post(
  '/:id/cancel',
  can('documents:write'),
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await cancelDocumentProcessing(user.id, req.params.id);
    await auditFromRequest(req, 'document.processing_cancelled', 'Document', req.params.id);
    res.json(result);
  }),
);

documentsRouter.get(
  '/:id/file',
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getDocumentSignedUrl(user.id, req.params.id));
  }),
);

documentsRouter.get(
  '/:id/download',
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const { buffer, fileName } = await downloadDocumentBuffer(user.id, req.params.id);
    const disposition = req.query.inline === 'true' ? 'inline' : 'attachment';
    const safeName = fileName.replace(/[\r\n"]/g, '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  }),
);

documentsRouter.get(
  '/:id/pages',
  validate(documentIdSchema, 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const pageNumber = req.query.pageNumber ? Number(req.query.pageNumber) : undefined;
    res.json(await getDocumentPages(user.id, req.params.id, pageNumber));
  }),
);

documentsRouter.get(
  '/:id/chunks',
  validate(documentIdSchema, 'params'),
  validate(chunkQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const { page, limit, pageNumber } = req.query as unknown as {
      page: number;
      limit: number;
      pageNumber?: number;
    };
    res.json(await getDocumentChunks(user.id, req.params.id, page, limit, pageNumber));
  }),
);
