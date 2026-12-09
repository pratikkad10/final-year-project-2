import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { ProjectCommentTarget, ProjectPublicAccess, ProjectShareRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { randomToken, sha256 } from '../../utils/crypto';
import { AppError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { appLink, sendProjectInviteEmail } from '../../services/email.service';
import { getObjectBuffer } from '../../services/storage.service';

export type ProjectEffectiveRole = ProjectShareRole | 'OWNER';

const ROLE_RANK: Record<ProjectEffectiveRole, number> = {
  VIEWER: 1,
  REVIEWER: 2,
  EDITOR: 3,
  OWNER: 4,
};

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PIN_COOKIE_PREFIX = 'cc_share_';

export function hasMinimumProjectRole(role: ProjectEffectiveRole, minRole: ProjectEffectiveRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

export function buildPublicShareCookieName(slug: string): string {
  return `${PIN_COOKIE_PREFIX}${sha256(slug).slice(0, 16)}`;
}

export function signPublicShareCookie(projectId: string, slug: string): string {
  return jwt.sign(
    { scope: 'public_project_pin', projectId, slugHash: sha256(slug) },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '12h' },
  );
}

export function verifyPublicShareCookie(token: string | undefined, projectId: string, slug: string): boolean {
  if (!token) return false;
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as {
      scope?: string;
      projectId?: string;
      slugHash?: string;
    };
    return (
      decoded.scope === 'public_project_pin' &&
      decoded.projectId === projectId &&
      decoded.slugHash === sha256(slug)
    );
  } catch {
    return false;
  }
}

export async function assertProjectAccess(
  userId: string,
  projectId: string,
  minRole: ProjectEffectiveRole = 'VIEWER',
) {
  const project = await prisma.researchProject.findUnique({
    where: { id: projectId },
    include: {
      owner: { select: { id: true, fullName: true, email: true } },
      members: {
        where: { userId },
        select: { id: true, role: true },
        take: 1,
      },
    },
  });
  if (!project) throw new NotFoundError('Research project');

  const role: ProjectEffectiveRole | null =
    project.ownerId === userId ? 'OWNER' : project.members[0]?.role ?? null;
  if (!role) throw new NotFoundError('Research project');
  if (!hasMinimumProjectRole(role, minRole)) {
    throw new ForbiddenError('You do not have permission for this project action');
  }
  return { project, role };
}

export async function assertProjectDocumentLinked(
  userId: string,
  projectId: string,
  documentId: string,
) {
  const access = await assertProjectAccess(userId, projectId, 'VIEWER');
  const link = await prisma.researchProjectDocument.findUnique({
    where: { projectId_documentId: { projectId, documentId } },
    include: {
      document: {
        include: {
          metadata: true,
        },
      },
    },
  });
  if (!link || link.document.deletedAt) throw new NotFoundError('Project document');
  return { ...access, document: link.document };
}

export async function getProjectSharingSettings(ownerId: string, projectId: string) {
  const project = await prisma.researchProject.findFirst({
    where: { id: projectId, ownerId },
    include: {
      members: {
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
      invites: {
        where: { acceptedAt: null, revokedAt: null },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!project) throw new NotFoundError('Research project');

  const shareUrl =
    project.publicAccess !== 'DISABLED' && project.publicSlug
      ? appLink(`/share/project/${project.publicSlug}`)
      : null;

  return {
    publicAccess: project.publicAccess,
    shareUrl,
    hasPin: Boolean(project.publicPinHash),
    publicExpiresAt: project.publicExpiresAt,
    publicShowNotes: project.publicShowNotes,
    publicShowCitations: project.publicShowCitations,
    publicShowJudgments: project.publicShowJudgments,
    publicShowComparisons: project.publicShowComparisons,
    publicShowTimeline: project.publicShowTimeline,
    publicAllowExport: project.publicAllowExport,
    publicAllowSourceDownload: project.publicAllowSourceDownload,
    publicViewCount: project.publicViewCount,
    publicLastViewedAt: project.publicLastViewedAt,
    members: project.members.map((m) => ({
      id: m.id,
      userId: m.userId,
      fullName: m.user.fullName,
      email: m.user.email,
      role: m.role,
      createdAt: m.createdAt,
    })),
    invites: project.invites.map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
    })),
  };
}

export interface UpdatePublicShareInput {
  publicAccess?: ProjectPublicAccess;
  pin?: string | null;
  expiresAt?: string | null;
  regenerateLink?: boolean;
  publicShowNotes?: boolean;
  publicShowCitations?: boolean;
  publicShowJudgments?: boolean;
  publicShowComparisons?: boolean;
  publicShowTimeline?: boolean;
  publicAllowExport?: boolean;
  publicAllowSourceDownload?: boolean;
}

export async function updatePublicShareSettings(
  ownerId: string,
  projectId: string,
  input: UpdatePublicShareInput,
) {
  const current = await prisma.researchProject.findFirst({ where: { id: projectId, ownerId } });
  if (!current) throw new NotFoundError('Research project');

  const nextAccess = input.publicAccess ?? current.publicAccess;
  let nextPinHash = current.publicPinHash;

  if (input.pin !== undefined) {
    if (input.pin === null || input.pin.trim() === '') {
      nextPinHash = null;
    } else {
      const trimmed = input.pin.trim();
      if (trimmed.length < 4 || trimmed.length > 20) {
        throw new ValidationError('Passcode must be between 4 and 20 characters');
      }
      nextPinHash = await bcrypt.hash(trimmed, 10);
    }
  }

  if (nextAccess === 'LINK_WITH_PIN' && !nextPinHash) {
    throw new ValidationError('Set a passcode before enabling PIN-protected sharing');
  }

  let nextSlug = current.publicSlug;
  if (input.regenerateLink || (nextAccess !== 'DISABLED' && !nextSlug)) {
    nextSlug = randomToken(24);
  }

  let nextExpiresAt = current.publicExpiresAt;
  if (input.expiresAt !== undefined) {
    if (input.expiresAt === null || input.expiresAt === '') {
      nextExpiresAt = null;
    } else {
      const parsed = new Date(input.expiresAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        throw new ValidationError('Expiration must be a valid future date');
      }
      nextExpiresAt = parsed;
    }
  }

  await prisma.researchProject.update({
    where: { id: projectId },
    data: {
      publicAccess: nextAccess,
      publicSlug: nextSlug,
      publicPinHash: nextPinHash,
      publicExpiresAt: nextExpiresAt,
      ...(input.publicShowNotes !== undefined ? { publicShowNotes: input.publicShowNotes } : {}),
      ...(input.publicShowCitations !== undefined ? { publicShowCitations: input.publicShowCitations } : {}),
      ...(input.publicShowJudgments !== undefined ? { publicShowJudgments: input.publicShowJudgments } : {}),
      ...(input.publicShowComparisons !== undefined
        ? { publicShowComparisons: input.publicShowComparisons }
        : {}),
      ...(input.publicShowTimeline !== undefined ? { publicShowTimeline: input.publicShowTimeline } : {}),
      ...(input.publicAllowExport !== undefined ? { publicAllowExport: input.publicAllowExport } : {}),
      ...(input.publicAllowSourceDownload !== undefined
        ? { publicAllowSourceDownload: input.publicAllowSourceDownload }
        : {}),
    },
  });

  return getProjectSharingSettings(ownerId, projectId);
}

export async function inviteProjectMembers(
  ownerId: string,
  projectId: string,
  input: { emails: string[]; role: ProjectShareRole },
) {
  const project = await prisma.researchProject.findFirst({
    where: { id: projectId, ownerId },
    include: { owner: { select: { id: true, fullName: true, email: true } } },
  });
  if (!project) throw new NotFoundError('Research project');

  const uniqueEmails = Array.from(
    new Set(
      input.emails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e && e !== project.owner.email.toLowerCase()),
    ),
  ).slice(0, 20);

  if (uniqueEmails.length === 0) {
    throw new ValidationError('Provide at least one collaborator email address other than your own');
  }

  const results: Array<{
    email: string;
    role: ProjectShareRole;
    status: 'invited' | 'member_updated';
    delivered: boolean;
    inviteUrl?: string;
  }> = [];

  for (const email of uniqueEmails) {
    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: { id: true, deletedAt: true },
    });

    if (existingUser && !existingUser.deletedAt) {
      const existingMember = await prisma.researchProjectMember.findUnique({
        where: { projectId_userId: { projectId, userId: existingUser.id } },
      });
      if (existingMember) {
        await prisma.researchProjectMember.update({
          where: { id: existingMember.id },
          data: { role: input.role },
        });
        results.push({ email, role: input.role, status: 'member_updated', delivered: true });
        continue;
      }
    }

    await prisma.researchProjectInvite.updateMany({
      where: { projectId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    const rawToken = randomToken(32);
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    await prisma.researchProjectInvite.create({
      data: {
        id: crypto.randomUUID(),
        projectId,
        email,
        role: input.role,
        tokenHash: sha256(rawToken),
        invitedById: ownerId,
        expiresAt,
      },
    });

    const delivery = await sendProjectInviteEmail({
      to: email,
      projectName: project.name,
      inviterName: project.owner.fullName,
      role: input.role,
      token: rawToken,
    }).catch((err) => {
      logger.warn({ err, email, projectId }, 'Project invite email delivery failed');
      return { delivered: false };
    });

    if (existingUser && !existingUser.deletedAt) {
      await prisma.notification
        .create({
          data: {
            userId: existingUser.id,
            type: 'INFO',
            title: 'Project invitation received',
            body: `${project.owner.fullName} invited you to collaborate on "${project.name}".`,
            link: `/share/invite/${encodeURIComponent(rawToken)}`,
          },
        })
        .catch(() => undefined);
    }

    const inviteUrl = appLink(`/share/invite/${encodeURIComponent(rawToken)}`);
    results.push({
      email,
      role: input.role,
      status: 'invited',
      delivered: delivery.delivered,
      inviteUrl,
    });
  }

  return { results };
}

export async function revokeProjectInvite(ownerId: string, projectId: string, inviteId: string) {
  await assertProjectAccess(ownerId, projectId, 'OWNER');
  const invite = await prisma.researchProjectInvite.findFirst({ where: { id: inviteId, projectId } });
  if (!invite) throw new NotFoundError('Project invitation');
  await prisma.researchProjectInvite.update({
    where: { id: inviteId },
    data: { revokedAt: new Date() },
  });
}

export async function updateProjectMemberRole(
  ownerId: string,
  projectId: string,
  memberId: string,
  role: ProjectShareRole,
) {
  await assertProjectAccess(ownerId, projectId, 'OWNER');
  const member = await prisma.researchProjectMember.findFirst({ where: { id: memberId, projectId } });
  if (!member) throw new NotFoundError('Project collaborator');
  return prisma.researchProjectMember.update({
    where: { id: memberId },
    data: { role },
    include: { user: { select: { id: true, fullName: true, email: true } } },
  });
}

export async function removeProjectMember(ownerId: string, projectId: string, memberId: string) {
  await assertProjectAccess(ownerId, projectId, 'OWNER');
  const member = await prisma.researchProjectMember.findFirst({ where: { id: memberId, projectId } });
  if (!member) throw new NotFoundError('Project collaborator');
  await prisma.researchProjectMember.delete({ where: { id: memberId } });
}

export async function listPendingInvitesForUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return [];
  const invites = await prisma.researchProjectInvite.findMany({
    where: {
      email: user.email.toLowerCase(),
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: {
      project: { select: { id: true, name: true, question: true } },
      invitedBy: { select: { fullName: true, email: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return invites.map((inv) => ({
    id: inv.id,
    projectId: inv.projectId,
    projectName: inv.project.name,
    projectQuestion: inv.project.question,
    inviterName: inv.invitedBy.fullName,
    inviterEmail: inv.invitedBy.email,
    role: inv.role,
    expiresAt: inv.expiresAt,
    createdAt: inv.createdAt,
  }));
}

export async function previewProjectInvite(rawToken: string) {
  const invite = await prisma.researchProjectInvite.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: {
      project: { select: { id: true, name: true, question: true } },
      invitedBy: { select: { fullName: true } },
    },
  });
  if (!invite) {
    return { valid: false, status: 'invalid' as const };
  }
  const now = new Date();
  if (invite.revokedAt) {
    return { valid: false, status: 'revoked' as const, projectName: invite.project.name };
  }
  if (invite.acceptedAt) {
    return {
      valid: false,
      status: 'accepted' as const,
      projectId: invite.projectId,
      projectName: invite.project.name,
    };
  }
  if (invite.expiresAt <= now) {
    return { valid: false, status: 'expired' as const, projectName: invite.project.name };
  }
  const [local, domain = ''] = invite.email.split('@');
  const maskedEmail = local ? `${local.slice(0, 2)}***@${domain}` : '***';
  return {
    valid: true,
    status: 'pending' as const,
    projectId: invite.projectId,
    projectName: invite.project.name,
    projectQuestion: invite.project.question,
    inviterName: invite.invitedBy.fullName,
    role: invite.role,
    maskedEmail,
    expiresAt: invite.expiresAt,
  };
}

export async function acceptProjectInviteByToken(userId: string, rawToken: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, fullName: true },
  });
  if (!user) throw new NotFoundError('User');

  const invite = await prisma.researchProjectInvite.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: { project: { select: { id: true, name: true, ownerId: true } } },
  });
  if (!invite) throw new NotFoundError('Project invitation');
  if (invite.revokedAt) throw new ValidationError('This invitation has been revoked by the project owner');
  if (invite.acceptedAt) {
    const member = await prisma.researchProjectMember.findUnique({
      where: { projectId_userId: { projectId: invite.projectId, userId } },
    });
    if (member || invite.project.ownerId === userId) {
      return { projectId: invite.projectId, projectName: invite.project.name, role: member?.role ?? 'OWNER' };
    }
    throw new ValidationError('This invitation has already been used');
  }
  if (invite.expiresAt <= new Date()) {
    throw new ValidationError('This invitation has expired');
  }
  if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
    throw new ForbiddenError('Sign in with the invited email address to accept this project invitation');
  }

  await prisma.$transaction([
    prisma.researchProjectMember.upsert({
      where: { projectId_userId: { projectId: invite.projectId, userId } },
      update: { role: invite.role },
      create: {
        id: crypto.randomUUID(),
        projectId: invite.projectId,
        userId,
        role: invite.role,
        addedById: invite.invitedById,
      },
    }),
    prisma.researchProjectInvite.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date() },
    }),
    prisma.notification.create({
      data: {
        userId: invite.project.ownerId,
        type: 'SUCCESS',
        title: 'Collaborator joined project',
        body: `${user.fullName} accepted your invitation to "${invite.project.name}".`,
        link: `/workspace/projects/${invite.projectId}`,
      },
    }),
  ]);

  return {
    projectId: invite.projectId,
    projectName: invite.project.name,
    role: invite.role,
  };
}

export async function acceptPendingInviteById(userId: string, inviteId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, fullName: true },
  });
  if (!user) throw new NotFoundError('User');

  const invite = await prisma.researchProjectInvite.findFirst({
    where: {
      id: inviteId,
      email: user.email.toLowerCase(),
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: { project: { select: { id: true, name: true, ownerId: true } } },
  });
  if (!invite) throw new NotFoundError('Project invitation');

  await prisma.$transaction([
    prisma.researchProjectMember.upsert({
      where: { projectId_userId: { projectId: invite.projectId, userId } },
      update: { role: invite.role },
      create: {
        id: crypto.randomUUID(),
        projectId: invite.projectId,
        userId,
        role: invite.role,
        addedById: invite.invitedById,
      },
    }),
    prisma.researchProjectInvite.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date() },
    }),
    prisma.notification.create({
      data: {
        userId: invite.project.ownerId,
        type: 'SUCCESS',
        title: 'Collaborator joined project',
        body: `${user.fullName} joined "${invite.project.name}".`,
        link: `/workspace/projects/${invite.projectId}`,
      },
    }),
  ]);

  return { projectId: invite.projectId, projectName: invite.project.name, role: invite.role };
}

export async function listProjectComments(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId, 'VIEWER');
  const comments = await prisma.researchProjectComment.findMany({
    where: { projectId },
    include: { author: { select: { id: true, fullName: true, email: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return comments;
}

export async function addProjectComment(
  userId: string,
  projectId: string,
  input: { body: string; targetType?: ProjectCommentTarget; targetId?: string },
) {
  await assertProjectAccess(userId, projectId, 'REVIEWER');
  return prisma.researchProjectComment.create({
    data: {
      id: crypto.randomUUID(),
      projectId,
      authorId: userId,
      targetType: input.targetType ?? 'PROJECT',
      targetId: input.targetId ?? null,
      body: input.body.trim().slice(0, 4000),
    },
    include: { author: { select: { id: true, fullName: true, email: true } } },
  });
}

export async function toggleResolveProjectComment(userId: string, projectId: string, commentId: string) {
  const { role } = await assertProjectAccess(userId, projectId, 'REVIEWER');
  const comment = await prisma.researchProjectComment.findFirst({ where: { id: commentId, projectId } });
  if (!comment) throw new NotFoundError('Review comment');
  if (comment.authorId !== userId && !hasMinimumProjectRole(role, 'EDITOR')) {
    throw new ForbiddenError('Only editors or the comment author can resolve this note');
  }
  return prisma.researchProjectComment.update({
    where: { id: commentId },
    data: { resolvedAt: comment.resolvedAt ? null : new Date() },
    include: { author: { select: { id: true, fullName: true, email: true } } },
  });
}

export async function deleteProjectComment(userId: string, projectId: string, commentId: string) {
  const { role } = await assertProjectAccess(userId, projectId, 'REVIEWER');
  const comment = await prisma.researchProjectComment.findFirst({ where: { id: commentId, projectId } });
  if (!comment) throw new NotFoundError('Review comment');
  if (comment.authorId !== userId && !hasMinimumProjectRole(role, 'EDITOR')) {
    throw new ForbiddenError('Only editors or the comment author can delete this comment');
  }
  await prisma.researchProjectComment.delete({ where: { id: commentId } });
}

export async function getProjectDocumentPreview(userId: string, projectId: string, documentId: string) {
  const { document } = await assertProjectDocumentLinked(userId, projectId, documentId);
  const [citations, relationships, timelineCount] = await Promise.all([
    prisma.savedCitation.findMany({
      where: { projectId, documentId },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.caseRelationship.findMany({
      where: { sourceDocumentId: documentId },
      orderBy: { createdAt: 'asc' },
      take: 40,
    }),
    prisma.legalTimelineEvent.count({ where: { documentId } }),
  ]);

  return {
    id: document.id,
    title: document.title,
    pageCount: document.pageCount,
    status: document.status,
    court: document.metadata?.court ?? null,
    caseNumber: document.metadata?.caseNumber ?? null,
    decisionDate: document.metadata?.decisionDate ?? null,
    judges: document.metadata?.judges ?? [],
    summary: document.summary,
    savedCitations: citations,
    relationships,
    timelineCount,
  };
}

export async function getProjectDocumentPdfBuffer(userId: string, projectId: string, documentId: string) {
  const { document } = await assertProjectDocumentLinked(userId, projectId, documentId);
  const buffer = await getObjectBuffer(document.storageKey);
  return { buffer, fileName: document.originalFileName || 'judgment.pdf' };
}

export async function resolvePublicProjectBySlug(slug: string, pinCookieToken?: string) {
  const project = await prisma.researchProject.findUnique({
    where: { publicSlug: slug },
    include: {
      owner: { select: { fullName: true } },
    },
  });
  if (!project || project.publicAccess === 'DISABLED') {
    throw new NotFoundError('Shared project');
  }
  if (project.publicExpiresAt && project.publicExpiresAt.getTime() <= Date.now()) {
    throw new AppError('This shared project link has expired', 410, 'SHARE_EXPIRED');
  }

  if (project.publicAccess === 'LINK_WITH_PIN') {
    const unlocked = verifyPublicShareCookie(pinCookieToken, project.id, slug);
    if (!unlocked) {
      return {
        locked: true as const,
        project: {
          name: project.name,
          ownerName: project.owner.fullName,
          expiresAt: project.publicExpiresAt,
        },
      };
    }
  }

  return { locked: false as const, project };
}

export async function verifyPublicProjectPin(slug: string, pin: string) {
  const project = await prisma.researchProject.findUnique({
    where: { publicSlug: slug },
    select: { id: true, publicAccess: true, publicPinHash: true, publicExpiresAt: true },
  });
  if (!project || project.publicAccess !== 'LINK_WITH_PIN' || !project.publicPinHash) {
    throw new NotFoundError('Shared project');
  }
  if (project.publicExpiresAt && project.publicExpiresAt.getTime() <= Date.now()) {
    throw new AppError('This shared project link has expired', 410, 'SHARE_EXPIRED');
  }
  const ok = await bcrypt.compare(pin, project.publicPinHash);
  if (!ok) {
    throw new ForbiddenError('Incorrect passcode');
  }
  return {
    cookieName: buildPublicShareCookieName(slug),
    cookieValue: signPublicShareCookie(project.id, slug),
  };
}

export async function getPublicProjectDossier(slug: string, pinCookieToken?: string) {
  const resolved = await resolvePublicProjectBySlug(slug, pinCookieToken);
  if (resolved.locked) return resolved;

  const { project } = resolved;
  const full = await prisma.researchProject.findUnique({
    where: { id: project.id },
    include: {
      owner: { select: { fullName: true } },
      documents: {
        include: {
          document: {
            include: {
              metadata: { select: { court: true, caseNumber: true, decisionDate: true, judges: true } },
            },
          },
        },
        orderBy: { addedAt: 'desc' },
      },
    },
  });
  if (!full) throw new NotFoundError('Shared project');

  await prisma.researchProject.update({
    where: { id: project.id },
    data: {
      publicViewCount: { increment: 1 },
      publicLastViewedAt: new Date(),
    },
  });

  const docIds = full.documents.filter((d) => !d.document.deletedAt).map((d) => d.document.id);
  const [notes, savedCitations, comparisons, timelineEvents, precedents] = await Promise.all([
    project.publicShowNotes
      ? prisma.researchNote.findMany({ where: { projectId: project.id }, orderBy: { updatedAt: 'desc' } })
      : Promise.resolve([]),
    project.publicShowCitations
      ? prisma.savedCitation.findMany({
          where: { projectId: project.id },
          orderBy: { createdAt: 'asc' },
          include: {
            document: { select: { id: true, title: true, metadata: { select: { court: true, caseNumber: true } } } },
          },
        })
      : Promise.resolve([]),
    project.publicShowComparisons
      ? prisma.judgmentComparison.findMany({
          where: { projectId: project.id },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            title: true,
            focus: true,
            documentTitles: true,
            comparison: true,
            createdAt: true,
          },
        })
      : Promise.resolve([]),
    project.publicShowTimeline && docIds.length > 0
      ? prisma.legalTimelineEvent.findMany({
          where: { documentId: { in: docIds } },
          include: { document: { select: { id: true, title: true } } },
          orderBy: [{ eventDate: 'asc' }, { pageNumber: 'asc' }],
          take: 120,
        })
      : Promise.resolve([]),
    project.publicShowTimeline && docIds.length > 0
      ? prisma.caseRelationship.findMany({
          where: { sourceDocumentId: { in: docIds } },
          include: {
            sourceDocument: { select: { id: true, title: true } },
            targetDocument: { select: { id: true, title: true } },
          },
          orderBy: { createdAt: 'asc' },
          take: 120,
        })
      : Promise.resolve([]),
  ]);

  return {
    locked: false as const,
    project: {
      id: full.id,
      name: full.name,
      description: full.description,
      question: full.question,
      status: full.status,
      ownerName: full.owner.fullName,
      updatedAt: full.updatedAt,
      expiresAt: full.publicExpiresAt,
      permissions: {
        showNotes: full.publicShowNotes,
        showCitations: full.publicShowCitations,
        showJudgments: full.publicShowJudgments,
        showComparisons: full.publicShowComparisons,
        showTimeline: full.publicShowTimeline,
        allowExport: full.publicAllowExport,
        allowSourceDownload: full.publicAllowSourceDownload,
      },
      documents: full.publicShowJudgments
        ? full.documents
            .filter((d) => !d.document.deletedAt)
            .map((d) => ({
              id: d.document.id,
              title: d.document.title,
              pageCount: d.document.pageCount,
              court: d.document.metadata?.court ?? null,
              caseNumber: d.document.metadata?.caseNumber ?? null,
              decisionDate: d.document.metadata?.decisionDate ?? null,
              judges: d.document.metadata?.judges ?? [],
            }))
        : [],
      notes: notes.map((n) => ({ id: n.id, title: n.title, content: n.content, updatedAt: n.updatedAt })),
      citations: savedCitations.map((c) => ({
        id: c.id,
        documentId: c.documentId,
        documentTitle: c.document.title,
        court: c.document.metadata?.court ?? null,
        caseNumber: c.document.metadata?.caseNumber ?? null,
        pageNumber: c.pageNumber,
        paragraphNumber: c.paragraphNumber,
        excerpt: c.excerpt,
        note: c.note,
        createdAt: c.createdAt,
      })),
      comparisons,
      timelineEvents: timelineEvents.map((e) => ({
        id: e.id,
        documentId: e.documentId,
        documentTitle: e.document.title,
        eventDate: e.eventDate,
        dateText: e.dateText,
        description: e.description,
        pageNumber: e.pageNumber,
        sourceExcerpt: e.sourceExcerpt,
      })),
      precedents: precedents.map((r) => ({
        id: r.id,
        sourceDocumentId: r.sourceDocumentId,
        sourceDocumentTitle: r.sourceDocument.title,
        citedCaseName: r.citedCaseName,
        relationshipType: r.relationshipType,
        pageNumber: r.pageNumber,
        evidenceExcerpt: r.evidenceExcerpt,
        linkedDocumentId: r.targetDocumentId,
        linkedDocumentTitle: r.targetDocument?.title ?? null,
      })),
    },
  };
}

export async function getPublicProjectDocumentPdfBuffer(
  slug: string,
  documentId: string,
  pinCookieToken?: string,
) {
  const resolved = await resolvePublicProjectBySlug(slug, pinCookieToken);
  if (resolved.locked) throw new ForbiddenError('Passcode required');
  const { project } = resolved;
  if (!project.publicAllowSourceDownload) {
    throw new ForbiddenError('Source PDF downloads are disabled for this shared link');
  }
  const link = await prisma.researchProjectDocument.findUnique({
    where: { projectId_documentId: { projectId: project.id, documentId } },
    include: { document: { select: { storageKey: true, originalFileName: true, deletedAt: true } } },
  });
  if (!link || link.document.deletedAt) throw new NotFoundError('Shared document');
  const buffer = await getObjectBuffer(link.document.storageKey);
  return { buffer, fileName: link.document.originalFileName || 'judgment.pdf' };
}
