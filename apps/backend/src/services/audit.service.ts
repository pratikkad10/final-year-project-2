import type { Request } from 'express';
import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import type { AuthenticatedRequest } from '../types/auth';

interface AuditInput {
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  actorId?: string | null;
  ip?: string;
  userAgent?: string;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        metadata: (input.metadata ?? undefined) as never,
        ip: input.ip?.slice(0, 100),
        userAgent: input.userAgent?.slice(0, 300),
      },
    });
  } catch (err) {
    logger.warn({ err, action: input.action }, 'Failed to write audit log');
  }
}

export async function auditFromRequest(
  req: Request,
  action: string,
  resourceType: string,
  resourceId?: string | null,
  metadata?: Record<string, unknown>,
): Promise<void> {
  const user = (req as AuthenticatedRequest).user;
  await recordAudit({
    action,
    resourceType,
    resourceId,
    metadata,
    actorId: user?.id,
    ip: req.ip,
    userAgent: req.header('user-agent') ?? undefined,
  });
}
