import type { Prisma, Role, UserStatus } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { aiClient } from '../../services/aiClient.service';
import { storageHealthy, storageUsage } from '../../services/storage.service';
import { createRedisClient, enqueueProcessing, queueHealth } from '../../services/queue.service';
import { getPagination } from '../../utils/http';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { recordAudit } from '../../services/audit.service';
import { logger } from '../../config/logger';

export async function adminStats() {
  const [users, documents, chunks, jobs, storageAgg, searches, chats, tokens] = await Promise.all([
    prisma.user.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.document.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.documentChunk.count(),
    prisma.documentProcessingJob.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.document.aggregate({ where: { deletedAt: null }, _sum: { fileSize: true } }),
    prisma.searchQuery.count(),
    prisma.chatMessage.count({ where: { role: 'USER' } }),
    prisma.aIUsageLog.aggregate({ _sum: { totalTokens: true }, where: { success: true } }),
  ]);

  let bucket: { totalObjects: number; totalBytes: number } | null = null;
  try {
    bucket = await storageUsage();
  } catch (err) {
    logger.warn({ err }, 'Could not read bucket usage');
  }

  return {
    users: {
      total: users.reduce((a, r) => a + r._count._all, 0),
      byStatus: Object.fromEntries(users.map((r) => [r.status, r._count._all])),
    },
    documents: {
      total: documents.reduce((a, r) => a + r._count._all, 0),
      byStatus: Object.fromEntries(documents.map((r) => [r.status, r._count._all])),
      chunks,
      bytesUsed: storageAgg._sum.fileSize ?? 0,
    },
    jobs: {
      total: jobs.reduce((a, r) => a + r._count._all, 0),
      byStatus: Object.fromEntries(jobs.map((r) => [r.status, r._count._all])),
    },
    research: { searches, chatQuestions: chats },
    ai: { totalTokens: tokens._sum.totalTokens ?? 0 },
    storage: bucket,
  };
}

export async function listUsers(query: Record<string, unknown>) {
  const { page, limit, skip, take } = getPagination(query, 25, 100);
  const search = typeof query.query === 'string' ? query.query.trim() : '';
  const where: Prisma.UserWhereInput = {
    ...(typeof query.status === 'string' && query.status ? { status: query.status as UserStatus } : {}),
    ...(typeof query.role === 'string' && query.role ? { role: query.role as Role } : {}),
    ...(search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' } },
            { fullName: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        emailVerifiedAt: true,
        createdAt: true,
        lastLoginAt: true,
        _count: { select: { documents: true, chatSessions: true } },
      },
    }),
    prisma.user.count({ where }),
  ]);
  return { items, total, page, limit };
}

export async function updateUser(
  actor: { id: string; role: Role },
  userId: string,
  input: { role?: Role; status?: UserStatus; fullName?: string },
) {
  if (actor.id === userId && (input.role || input.status)) {
    throw new ForbiddenError('You cannot change your own role or account status');
  }
  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target) throw new NotFoundError('User');

  if (input.role) {
    if (actor.role !== 'SUPER_ADMIN' && (input.role === 'ADMIN' || input.role === 'SUPER_ADMIN')) {
      throw new ForbiddenError('Only a super administrator can grant administrator roles');
    }
    if (actor.role === 'ADMIN' && ['ADMIN', 'SUPER_ADMIN'].includes(target.role)) {
      throw new ForbiddenError('Administrators cannot modify other administrators');
    }
    if (target.role === 'SUPER_ADMIN' && input.role !== 'SUPER_ADMIN') {
      const remaining = await prisma.user.count({
        where: { role: 'SUPER_ADMIN', status: 'ACTIVE', deletedAt: null, id: { not: target.id } },
      });
      if (remaining === 0) throw new ConflictError('At least one active super administrator must remain');
    }
  }

  if (input.status && target.role === 'SUPER_ADMIN' && input.status !== 'ACTIVE') {
    const remaining = await prisma.user.count({
      where: { role: 'SUPER_ADMIN', status: 'ACTIVE', deletedAt: null, id: { not: target.id } },
    });
    if (remaining === 0) throw new ConflictError('At least one active super administrator must remain');
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(input.role ? { role: input.role } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.fullName ? { fullName: input.fullName } : {}),
    },
    select: { id: true, email: true, fullName: true, role: true, status: true },
  });

  if (input.status && input.status !== 'ACTIVE') {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  await recordAudit({
    action: 'admin.user_updated',
    resourceType: 'User',
    resourceId: userId,
    actorId: actor.id,
    metadata: { role: input.role, status: input.status },
  });

  return updated;
}

export async function listJobs(query: Record<string, unknown>) {
  const { page, limit, skip, take } = getPagination(query, 25, 100);
  const status = typeof query.status === 'string' && query.status ? query.status : undefined;
  const where: Prisma.DocumentProcessingJobWhereInput = status
    ? { status: status as Prisma.DocumentProcessingJobWhereInput['status'] }
    : {};
  const [items, total] = await Promise.all([
    prisma.documentProcessingJob.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: {
        document: { select: { id: true, title: true, owner: { select: { email: true } } } },
        _count: { select: { logs: true } },
      },
    }),
    prisma.documentProcessingJob.count({ where }),
  ]);
  return {
    items: items.map((j) => ({
      id: j.id,
      documentId: j.documentId,
      documentTitle: j.document.title,
      ownerEmail: j.document.owner.email,
      status: j.status,
      stage: j.stage,
      progress: j.progress,
      attempts: j.attempts,
      error: j.error,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      logCount: j._count.logs,
    })),
    total,
    page,
    limit,
  };
}

export async function adminRetryJob(actorId: string, jobId: string) {
  const job = await prisma.documentProcessingJob.findUnique({
    where: { id: jobId },
    include: { document: true },
  });
  if (!job) throw new NotFoundError('Processing job');
  if (['QUEUED', 'ACTIVE'].includes(job.status)) throw new ConflictError('This job is already queued or active');

  const newJob = await prisma.documentProcessingJob.create({
    data: { documentId: job.documentId, status: 'QUEUED', stage: 'QUEUED', progress: 0 },
  });
  await prisma.document.update({
    where: { id: job.documentId },
    data: { status: 'QUEUED', processingError: null },
  });
  try {
    const bullJobId = await enqueueProcessing(job.documentId, newJob.id);
    await prisma.documentProcessingJob.update({ where: { id: newJob.id }, data: { bullJobId } });
  } catch {
    await prisma.document.update({
      where: { id: job.documentId },
      data: { status: 'FAILED', processingError: 'Queue unavailable' },
    });
    throw new ValidationError('The processing queue is unavailable');
  }
  await recordAudit({
    action: 'admin.job_retried',
    resourceType: 'DocumentProcessingJob',
    resourceId: newJob.id,
    actorId,
    metadata: { originalJobId: jobId },
  });
  return { jobId: newJob.id, status: 'QUEUED' };
}

export async function usageStats(days = 14) {
  const since = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000);
  since.setHours(0, 0, 0, 0);

  const [daily, byKind, byModel, topUsers] = await Promise.all([
    prisma.$queryRaw<Array<{ day: string; tokens: bigint; calls: bigint }>>`
      SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS day,
             COALESCE(SUM("totalTokens"), 0)::bigint AS tokens,
             COUNT(*)::bigint AS calls
      FROM "AIUsageLog"
      WHERE "createdAt" >= ${since}
      GROUP BY 1
      ORDER BY 1
    `,
    prisma.aIUsageLog.groupBy({
      by: ['kind'],
      where: { createdAt: { gte: since } },
      _sum: { totalTokens: true },
      _count: { _all: true },
    }),
    prisma.aIUsageLog.groupBy({
      by: ['provider', 'model'],
      where: { createdAt: { gte: since } },
      _sum: { totalTokens: true },
      _count: { _all: true },
    }),
    prisma.aIUsageLog.groupBy({
      by: ['userId'],
      where: { createdAt: { gte: since }, userId: { not: null } },
      _sum: { totalTokens: true },
      orderBy: { _sum: { totalTokens: 'desc' } },
      take: 10,
    }),
  ]);

  const userIds = topUsers.map((u) => u.userId).filter((id): id is string => Boolean(id));
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, email: true, fullName: true },
  });
  const userMap = new Map(users.map((u) => [u.id, u]));

  return {
    daily: daily.map((d) => ({ day: d.day, tokens: Number(d.tokens), calls: Number(d.calls) })),
    byKind: byKind.map((k) => ({ kind: k.kind, tokens: k._sum.totalTokens ?? 0, calls: k._count._all })),
    byModel: byModel.map((m) => ({
      provider: m.provider,
      model: m.model,
      tokens: m._sum.totalTokens ?? 0,
      calls: m._count._all,
    })),
    topUsers: topUsers.map((u) => ({
      userId: u.userId,
      email: u.userId ? userMap.get(u.userId)?.email ?? 'unknown' : 'deleted user',
      name: u.userId ? userMap.get(u.userId)?.fullName ?? '' : '',
      tokens: u._sum.totalTokens ?? 0,
    })),
  };
}

export async function auditLogs(query: Record<string, unknown>) {
  const { page, limit, skip, take } = getPagination(query, 30, 100);
  const search = typeof query.query === 'string' ? query.query.trim() : '';
  const where: Prisma.AuditLogWhereInput = search
    ? { OR: [{ action: { contains: search, mode: 'insensitive' } }, { resourceType: { contains: search, mode: 'insensitive' } }] }
    : {};
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: { actor: { select: { email: true, fullName: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { items, total, page, limit };
}

export async function providerStatus() {
  const [config, dbProviders] = await Promise.all([
    aiClient.providers().catch((err) => ({ error: err instanceof Error ? err.message : 'AI service unavailable' })),
    prisma.aIProvider.findMany({ include: { models: true } }),
  ]);
  return { config, providers: dbProviders };
}

export async function testProvider(actorId: string, kind: 'llm' | 'embedding') {
  const result = await aiClient.testProvider(kind);
  await recordAudit({
    action: 'admin.provider_tested',
    resourceType: 'AIProvider',
    resourceId: kind,
    actorId,
    metadata: { ok: result.ok },
  });
  return result;
}

export async function systemHealth() {
  const started = Date.now();
  let dbOk = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch (err) {
    logger.error({ err }, 'Database health check failed');
  }

  const redis = await new Promise<{ ok: boolean; latencyMs: number }>((resolve) => {
    const client = createRedisClient();
    const start = Date.now();
    const timeout = setTimeout(() => {
      client.disconnect();
      resolve({ ok: false, latencyMs: Date.now() - start });
    }, 3000);
    client
      .ping()
      .then(() => {
        clearTimeout(timeout);
        client.disconnect();
        resolve({ ok: true, latencyMs: Date.now() - start });
      })
      .catch(() => {
        clearTimeout(timeout);
        client.disconnect();
        resolve({ ok: false, latencyMs: Date.now() - start });
      });
  });

  const [storage, queue, ai] = await Promise.all([
    storageHealthy(),
    queueHealth(),
    aiClient
      .health()
      .then((h) => ({ available: true, ...h }))
      .catch(() => ({ available: false, providers: null })),
  ]);

  return {
    database: { ok: dbOk, latencyMs: Date.now() - started },
    redis,
    storage: { ok: storage },
    queue,
    ai,
    uptimeSeconds: Math.round(process.uptime()),
    memory: process.memoryUsage(),
    nodeVersion: process.version,
  };
}

export async function getSettings() {
  return prisma.systemSetting.findMany({ orderBy: { key: 'asc' } });
}

export async function updateSetting(actorId: string, key: string, value: unknown) {
  const setting = await prisma.systemSetting.upsert({
    where: { key },
    create: { key, value: value as never, updatedById: actorId },
    update: { value: value as never, updatedById: actorId },
  });
  await recordAudit({
    action: 'admin.setting_updated',
    resourceType: 'SystemSetting',
    resourceId: key,
    actorId,
  });
  return setting;
}
