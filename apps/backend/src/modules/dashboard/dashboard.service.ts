import { prisma } from '../../config/prisma';
import { aiClient } from '../../services/aiClient.service';
import { usageToday } from '../../services/usage.service';
import { logger } from '../../config/logger';
import { queueHealth } from '../../services/queue.service';

export type DashboardActivityCategory =
  | 'document_uploaded'
  | 'judgment_processed'
  | 'question_asked'
  | 'search_performed';

interface ActivityFeedItem {
  id: string;
  action: string;
  category: DashboardActivityCategory;
  description: string;
  href: string;
  resourceType: string;
  resourceId: string | null;
  createdAt: Date;
}

function summarizeText(value: string, maxLength = 68): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

export async function getDashboard(userId: string) {
  const since = new Date(Date.now() - 13 * 24 * 60 * 60 * 1000);
  since.setHours(0, 0, 0, 0);

  const [
    grouped,
    storage,
    recentDocuments,
    processedDocuments,
    recentQuestions,
    recentSearches,
    projects,
    queryCount,
    chatCount,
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
    prisma.document.findMany({
      where: { ownerId: userId, scope: 'LIBRARY', deletedAt: null, status: 'PROCESSED', processedAt: { not: null } },
      orderBy: { processedAt: 'desc' },
      take: 5,
      select: { id: true, title: true, processedAt: true },
    }),
    prisma.chatMessage.findMany({
      where: { role: 'USER', session: { ownerId: userId } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, content: true, createdAt: true, sessionId: true },
    }),
    prisma.searchQuery.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, query: true, resultCount: true, createdAt: true },
    }),
    prisma.researchProject.findMany({
      where: { ownerId: userId },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      include: { _count: { select: { documents: true, savedCitations: true, notes: true } } },
    }),
    prisma.searchQuery.count({ where: { userId } }),
    prisma.chatMessage.count({ where: { role: 'USER', session: { ownerId: userId } } }),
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

  const activityFeed: ActivityFeedItem[] = [
    ...recentDocuments.map((doc) => ({
      id: `upload-${doc.id}`,
      action: 'documents.uploaded',
      category: 'document_uploaded' as const,
      description: `Uploaded "${summarizeText(doc.title, 60)}"`,
      href: `/judgments/${doc.id}`,
      resourceType: 'document',
      resourceId: doc.id,
      createdAt: doc.uploadedAt,
    })),
    ...processedDocuments.flatMap((doc) =>
      doc.processedAt
        ? [
            {
              id: `processed-${doc.id}`,
              action: 'documents.processed',
              category: 'judgment_processed' as const,
              description: `Processed "${summarizeText(doc.title, 60)}"`,
              href: `/judgments/${doc.id}`,
              resourceType: 'document',
              resourceId: doc.id,
              createdAt: doc.processedAt,
            },
          ]
        : [],
    ),
    ...recentQuestions.map((msg) => ({
      id: `question-${msg.id}`,
      action: 'assistant.question',
      category: 'question_asked' as const,
      description: `Asked "${summarizeText(msg.content, 64)}"`,
      href: `/assistant/${msg.sessionId}`,
      resourceType: 'chat_session',
      resourceId: msg.sessionId,
      createdAt: msg.createdAt,
    })),
    ...recentSearches.map((item) => ({
      id: `search-${item.id}`,
      action: 'search.performed',
      category: 'search_performed' as const,
      description: `Searched "${summarizeText(item.query, 64)}"`,
      href: `/search?q=${encodeURIComponent(item.query)}`,
      resourceType: 'search_query',
      resourceId: item.id,
      createdAt: item.createdAt,
    })),
  ]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 8);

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
    recentActivity: activityFeed,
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
