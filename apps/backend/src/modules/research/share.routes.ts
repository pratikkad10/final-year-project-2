import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { auditFromRequest } from '../../services/audit.service';
import {
  acceptPendingInviteById,
  acceptProjectInviteByToken,
  addProjectComment,
  deleteProjectComment,
  getProjectDocumentPdfBuffer,
  getProjectDocumentPreview,
  getProjectSharingSettings,
  inviteProjectMembers,
  listPendingInvitesForUser,
  listProjectComments,
  removeProjectMember,
  revokeProjectInvite,
  toggleResolveProjectComment,
  updateProjectMemberRole,
  updatePublicShareSettings,
} from './share.service';

export const shareRouter = Router();
shareRouter.use(authenticate, requireVerified);

const publicShareSchema = z.object({
  publicAccess: z.enum(['DISABLED', 'LINK', 'LINK_WITH_PIN']).optional(),
  pin: z.string().max(20).nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  regenerateLink: z.boolean().optional(),
  publicShowNotes: z.boolean().optional(),
  publicShowCitations: z.boolean().optional(),
  publicShowJudgments: z.boolean().optional(),
  publicShowComparisons: z.boolean().optional(),
  publicShowTimeline: z.boolean().optional(),
  publicAllowExport: z.boolean().optional(),
  publicAllowSourceDownload: z.boolean().optional(),
});

const inviteMembersSchema = z.object({
  emails: z.array(z.string().trim().email()).min(1).max(20),
  role: z.enum(['VIEWER', 'REVIEWER', 'EDITOR']).default('VIEWER'),
});

const commentSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  targetType: z.enum(['PROJECT', 'NOTE', 'CITATION']).optional(),
  targetId: z.string().uuid().optional(),
});

shareRouter.get(
  '/invites/pending',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json({ items: await listPendingInvitesForUser(user.id) });
  }),
);

shareRouter.post(
  '/invites/accept',
  validate(z.object({ token: z.string().trim().min(10).max(200) })),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const joined = await acceptProjectInviteByToken(user.id, req.body.token);
    await auditFromRequest(req, 'research.project_invite_accepted', 'ResearchProject', joined.projectId);
    res.json(joined);
  }),
);

shareRouter.post(
  '/invites/:inviteId/accept',
  validate(z.object({ inviteId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const joined = await acceptPendingInviteById(user.id, req.params.inviteId);
    await auditFromRequest(req, 'research.project_invite_accepted', 'ResearchProject', joined.projectId);
    res.json(joined);
  }),
);

shareRouter.get(
  '/projects/:id/sharing',
  validate(z.object({ id: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getProjectSharingSettings(user.id, req.params.id));
  }),
);

shareRouter.patch(
  '/projects/:id/sharing/public',
  validate(z.object({ id: z.string().uuid() }), 'params'),
  validate(publicShareSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const updated = await updatePublicShareSettings(user.id, req.params.id, req.body);
    await auditFromRequest(req, 'research.project_public_share_updated', 'ResearchProject', req.params.id, {
      publicAccess: updated.publicAccess,
    });
    res.json(updated);
  }),
);

shareRouter.post(
  '/projects/:id/invites',
  validate(z.object({ id: z.string().uuid() }), 'params'),
  validate(inviteMembersSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await inviteProjectMembers(user.id, req.params.id, req.body);
    await auditFromRequest(req, 'research.project_invites_sent', 'ResearchProject', req.params.id, {
      count: result.results.length,
      role: req.body.role,
    });
    res.status(201).json(result);
  }),
);

shareRouter.delete(
  '/projects/:id/invites/:inviteId',
  validate(z.object({ id: z.string().uuid(), inviteId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await revokeProjectInvite(user.id, req.params.id, req.params.inviteId);
    res.status(204).end();
  }),
);

shareRouter.patch(
  '/projects/:id/members/:memberId',
  validate(z.object({ id: z.string().uuid(), memberId: z.string().uuid() }), 'params'),
  validate(z.object({ role: z.enum(['VIEWER', 'REVIEWER', 'EDITOR']) })),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await updateProjectMemberRole(user.id, req.params.id, req.params.memberId, req.body.role));
  }),
);

shareRouter.delete(
  '/projects/:id/members/:memberId',
  validate(z.object({ id: z.string().uuid(), memberId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await removeProjectMember(user.id, req.params.id, req.params.memberId);
    res.status(204).end();
  }),
);

shareRouter.get(
  '/projects/:id/comments',
  validate(z.object({ id: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json({ items: await listProjectComments(user.id, req.params.id) });
  }),
);

shareRouter.post(
  '/projects/:id/comments',
  validate(z.object({ id: z.string().uuid() }), 'params'),
  validate(commentSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const comment = await addProjectComment(user.id, req.params.id, req.body);
    res.status(201).json(comment);
  }),
);

shareRouter.patch(
  '/projects/:id/comments/:commentId/resolve',
  validate(z.object({ id: z.string().uuid(), commentId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await toggleResolveProjectComment(user.id, req.params.id, req.params.commentId));
  }),
);

shareRouter.delete(
  '/projects/:id/comments/:commentId',
  validate(z.object({ id: z.string().uuid(), commentId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await deleteProjectComment(user.id, req.params.id, req.params.commentId);
    res.status(204).end();
  }),
);

shareRouter.get(
  '/projects/:id/documents/:documentId/preview',
  validate(z.object({ id: z.string().uuid(), documentId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getProjectDocumentPreview(user.id, req.params.id, req.params.documentId));
  }),
);

shareRouter.get(
  '/projects/:id/documents/:documentId/download',
  validate(z.object({ id: z.string().uuid(), documentId: z.string().uuid() }), 'params'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const { buffer, fileName } = await getProjectDocumentPdfBuffer(user.id, req.params.id, req.params.documentId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/["\r\n]/g, '')}"`);
    res.send(buffer);
  }),
);
