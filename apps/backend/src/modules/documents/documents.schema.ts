import { z } from 'zod';

export const documentScopeSchema = z.enum(['LIBRARY', 'COMPARISON']);

export const documentStatusSchema = z.enum([
  'PENDING',
  'UPLOADED',
  'QUEUED',
  'PROCESSING',
  'OCR_REQUIRED',
  'PROCESSED',
  'FAILED',
  'ARCHIVED',
]);

export const listDocumentsSchema = z.object({
  query: z.string().trim().max(200).optional(),
  court: z.string().trim().max(200).optional(),
  caseNumber: z.string().trim().max(120).optional(),
  judge: z.string().trim().max(120).optional(),
  provision: z.string().trim().max(120).optional(),
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').filter(Boolean) : undefined))
    .pipe(z.array(documentStatusSchema).optional()),
  tagIds: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').filter(Boolean) : undefined)),
  collectionId: z.string().uuid().optional(),
  scope: documentScopeSchema.default('LIBRARY'),
  decisionFrom: z.string().optional(),
  decisionTo: z.string().optional(),
  sortBy: z.enum(['uploadedAt', 'decisionDate', 'title', 'updatedAt']).default('uploadedAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  includeArchived: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

export const updateDocumentSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  decision: z.string().trim().max(5000).nullable().optional(),
  caseTitle: z.string().trim().max(300).optional(),
  court: z.string().trim().max(200).nullable().optional(),
  caseNumber: z.string().trim().max(120).nullable().optional(),
  decisionDate: z.string().datetime().nullable().optional(),
  judges: z.array(z.string().trim().max(120)).max(30).optional(),
  parties: z.array(z.string().trim().max(200)).max(30).optional(),
  acts: z.array(z.string().trim().max(200)).max(50).optional(),
  sections: z.array(z.string().trim().max(60)).max(100).optional(),
  keywords: z.array(z.string().trim().max(80)).max(50).optional(),
  tagIds: z.array(z.string().uuid()).max(20).optional(),
  archived: z.boolean().optional(),
});

export const retryProcessingSchema = z.object({
  force: z.boolean().optional().default(false),
});

export const chunkQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  pageNumber: z.coerce.number().int().min(1).optional(),
});

export const documentIdSchema = z.object({ id: z.string().uuid() });

export type ListDocumentsInput = z.infer<typeof listDocumentsSchema>;
