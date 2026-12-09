import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { auditFromRequest } from '../../services/audit.service';
import {
  addProjectDocuments,
  createNote,
  createProject,
  deleteCitation,
  deleteNote,
  deleteProject,
  getProjectDetail,
  listCitations,
  listNotes,
  listProjects,
  removeProjectDocument,
  saveCitation,
  updateNote,
  updateProject,
} from './research.service';
import { getProjectMatterIntelligence, linkResourceToProject, refreshProjectIntelligence } from './matter.service';
import { shareRouter } from './share.routes';

export const researchRouter = Router();
researchRouter.use(authenticate, requireVerified);
researchRouter.use(shareRouter);

const projectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  question: z.string().trim().max(2000).optional(),
});

const projectUpdateSchema = projectSchema.partial().extend({
  status: z.enum(['ACTIVE', 'ARCHIVED', 'COMPLETED']).optional(),
});

const noteSchema = z.object({
  title: z.string().trim().min(1).max(300),
  content: z.string().max(50000),
  projectId: z.string().uuid().optional(),
});

researchRouter.get(
  '/projects',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json({ items: await listProjects(user.id) });
  }),
);

researchRouter.post(
  '/projects',
  validate(projectSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const project = await createProject(user.id, req.body);
    await auditFromRequest(req, 'research.project_created', 'ResearchProject', project.id);
    res.status(201).json(project);
  }),
);

researchRouter.get(
  '/projects/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getProjectDetail(user.id, req.params.id));
  }),
);

researchRouter.patch(
  '/projects/:id',
  validate(projectUpdateSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await updateProject(user.id, req.params.id, req.body));
  }),
);

researchRouter.delete(
  '/projects/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await deleteProject(user.id, req.params.id);
    await auditFromRequest(req, 'research.project_deleted', 'ResearchProject', req.params.id);
    res.status(204).end();
  }),
);

researchRouter.post(
  '/projects/:id/documents',
  validate(z.object({ documentIds: z.array(z.string().uuid()).min(1).max(100) })),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await addProjectDocuments(user.id, req.params.id, req.body.documentIds));
  }),
);

researchRouter.delete(
  '/projects/:id/documents/:documentId',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await removeProjectDocument(user.id, req.params.id, req.params.documentId);
    res.status(204).end();
  }),
);

researchRouter.get(
  '/notes',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    res.json({ items: await listNotes(user.id, projectId) });
  }),
);

researchRouter.post(
  '/notes',
  validate(noteSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.status(201).json(await createNote(user.id, req.body));
  }),
);

researchRouter.patch(
  '/notes/:id',
  validate(
    z.object({
      title: z.string().trim().min(1).max(300).optional(),
      content: z.string().max(50000).optional(),
      projectId: z.string().uuid().nullable().optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await updateNote(user.id, req.params.id, req.body));
  }),
);

researchRouter.delete(
  '/notes/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await deleteNote(user.id, req.params.id);
    res.status(204).end();
  }),
);

researchRouter.get(
  '/citations',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    res.json({ items: await listCitations(user.id, projectId) });
  }),
);

researchRouter.post(
  '/citations',
  validate(
    z.object({
      chunkId: z.string().uuid(),
      projectId: z.string().uuid().optional(),
      note: z.string().max(2000).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const citation = await saveCitation(user.id, req.body);
    await auditFromRequest(req, 'research.citation_saved', 'SavedCitation', citation.id);
    res.status(201).json(citation);
  }),
);

researchRouter.delete(
  '/citations/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await deleteCitation(user.id, req.params.id);
    res.status(204).end();
  }),
);

researchRouter.get(
  '/projects/:id/intelligence',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getProjectMatterIntelligence(user.id, req.params.id));
  }),
);

researchRouter.post(
  '/projects/:id/intelligence/refresh',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await refreshProjectIntelligence(user.id, req.params.id));
  }),
);

researchRouter.post(
  '/projects/:id/links',
  validate(
    z.object({
      chatSessionId: z.string().uuid().optional(),
      comparisonId: z.string().uuid().optional(),
      action: z.enum(['attach', 'detach']).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await linkResourceToProject(user.id, req.params.id, req.body));
  }),
);
