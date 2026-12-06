import { prisma } from '../../config/prisma';
import { aiClient } from '../../services/aiClient.service';
import { usageToday } from '../../services/usage.service';
import { logger } from '../../config/logger';
import { queueHealth } from '../../services/queue.service';

export async function getDashboard(userId: string) {
  const since = new Date(Date.now() - 13 * 24 * 60 * 60 * 1000);
  since.setHours(0, 0, 0, 0);

  const [
    grouped,
    storage,
    recentDocuments,
    projects,
    queryCount,
    chatCount,
    recentActivity,
    usage,
    processingJobs,
    providers,
    queue,
    unreadNotifications,
  ] = await Promise.all([
    prisma.document.groupBy({
      by: ['status'],
      where: { ownerId: userId, scope: 'LIBRARY', deletedAt: null },
      _count: { _all: true },
    }),
    prisma.document.aggregate({
      where: { ownerId: userId, scope: 'LIBRARY', deletedAt: null },
      _sum: { fileSize: true },
      _count: { _all: true },
    }),
    prisma.document.findMany({
      where: { ownerId: userId, scope: 'LIBRARY', deletedAt: null },
      orderBy: { uploadedAt: 'desc' },
      take: 5,
      include: { metadata: { select: { court: true, decisionDate: true } } },
    }),
    prisma.researchProject.findMany({
      where: { ownerId: userId },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      include: { _count: { select: { documents: true, savedCitations: true, notes: true } } },
    }),
    prisma.searchQuery.count({ where: { userId } }),
    prisma.chatMessage.count({ where: { role: 'USER', session: { ownerId: userId } } }),
    prisma.auditLog.findMany({
      where: { actorId: userId },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    usageToday(userId),
    prisma.documentProcessingJob.findMany({
      where: { document: { ownerId: userId, scope: 'LIBRARY', deletedAt: null }, createdAt: { gte: since } },
      select: { status: true, createdAt: true, finishedAt: true },
    }),
    aiClient
      .health()
      .then((h) => ({ available: true, ...h }))
      .catch((err) => {
        logger.warn({ err }, 'AI service health check failed');
        return { available: false, providers: null };
      }),
    queueHealth(),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);

  const byStatus: Record<string, number> = {};
  for (const row of grouped) byStatus[row.status] = row._count._all;

  const activityDays: Array<{ date: string; uploaded: number; processed: number; failed: number }> = [];
  for (let i = 13; i >= 0; i -= 1) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - i);
    const key = day.toISOString().slice(0, 10);
    const dayEnd = new Date(day);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const jobs = processingJobs.filter((j) => j.createdAt >= day && j.createdAt < dayEnd);
    activityDays.push({
      date: key,
      uploaded: jobs.length,
      processed: jobs.filter((j) => j.status === 'COMPLETED').length,
      failed: jobs.filter((j) => j.status === 'FAILED').length,
    });
  }

  const totalDocuments = Object.values(byStatus).reduce((a, b) => a + b, 0);

  return {
    documents: {
      total: totalDocuments,
      processed: byStatus.PROCESSED ?? 0,
      processing: (byStatus.PROCESSING ?? 0) + (byStatus.QUEUED ?? 0),
      failed: byStatus.FAILED ?? 0,
      ocrRequired: byStatus.OCR_REQUIRED ?? 0,
      archived: byStatus.ARCHIVED ?? 0,
      pending: (byStatus.PENDING ?? 0) + (byStatus.UPLOADED ?? 0),
      byStatus,
    },
    research: {
      queries: queryCount,
      chatQuestions: chatCount,
      total: queryCount + chatCount,
    },
    storage: {
      bytesUsed: storage._sum.fileSize ?? 0,
      documents: storage._count._all,
    },
    usage: {
      calls: usage.calls,
    },
    recentDocuments: recentDocuments.map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      court: d.metadata?.court ?? null,
      decisionDate: d.metadata?.decisionDate ?? null,
      uploadedAt: d.uploadedAt,
      pageCount: d.pageCount,
    })),
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      updatedAt: p.updatedAt,
      documentCount: p._count.documents,
      citationCount: p._count.savedCitations,
      noteCount: p._count.notes,
    })),
    recentActivity: recentActivity.map((a) => ({
      id: a.id,
      action: a.action,
      resourceType: a.resourceType,
      resourceId: a.resourceId,
      createdAt: a.createdAt,
    })),
    processingActivity: activityDays,
    ai: {
      available: providers.available,
      assistantReady: Boolean(providers.providers?.llm?.configured),
      searchReady: Boolean(providers.providers?.embedding?.configured),
      demoMode: Boolean(providers.providers?.llm?.devProvider),
    },
    queue,
    unreadNotifications,
  };
}
