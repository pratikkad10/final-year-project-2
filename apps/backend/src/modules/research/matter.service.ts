import type { EntityType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { NotFoundError, ValidationError } from '../../utils/errors';
import { getEntities, getPrecedents, getTimeline } from '../analysis/analysis.service';
import { assertProjectAccess } from './share.service';

export interface MatterEntitySummary {
  key: string;
  type: EntityType;
  value: string;
  count: number;
  documents: Array<{ id: string; title: string; pages: number[] }>;
}

export async function getProjectMatterIntelligence(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId, 'VIEWER');

  const project = await prisma.researchProject.findUnique({
    where: { id: projectId },
    include: {
      documents: {
        include: {
          document: {
            select: {
              id: true,
              ownerId: true,
              title: true,
              status: true,
              processedAt: true,
              metadata: { select: { court: true, caseNumber: true, decisionDate: true } },
            },
          },
        },
        orderBy: { addedAt: 'asc' },
      },
      chatSessions: {
        orderBy: { updatedAt: 'desc' },
        include: {
          _count: { select: { messages: true, documents: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { content: true, createdAt: true } },
        },
      },
      comparisons: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          focus: true,
          documentIds: true,
          documentTitles: true,
          provider: true,
          model: true,
          version: true,
          createdAt: true,
          updatedAt: true,
          comparison: true,
          citations: true,
        },
      },
    },
  });
  if (!project) throw new NotFoundError('Research project');

  const readyDocs = project.documents
    .map((d) => d.document)
    .filter((d) => d.status === 'PROCESSED' || (d.status === 'ARCHIVED' && Boolean(d.processedAt)));
  const docIds = readyDocs.map((d) => d.id);
  const docTitleMap = new Map(readyDocs.map((d) => [d.id, d.title]));
  const docIdSet = new Set(docIds);

  if (docIds.length === 0) {
    return {
      projectId,
      documentCount: 0,
      unextractedDocumentIds: [],
      precedents: [],
      conflictsCount: 0,
      internalLinkCount: 0,
      timeline: [],
      entities: [],
      chatSessions: project.chatSessions.map((s) => ({
        id: s.id,
        title: s.title,
        messageCount: s._count.messages,
        documentCount: s._count.documents,
        lastMessage: s.messages[0]?.content.slice(0, 160) ?? null,
        updatedAt: s.updatedAt,
      })),
      comparisons: project.comparisons.map((c) => ({
        id: c.id,
        title: c.title,
        focus: c.focus,
        documentIds: c.documentIds,
        documentTitles: c.documentTitles,
        version: c.version,
        provider: c.provider,
        model: c.model,
        createdAt: c.createdAt,
      })),
    };
  }

  const [relationships, timelineRows, entityRows, usageLogs] = await Promise.all([
    prisma.caseRelationship.findMany({
      where: {
        OR: [{ sourceDocumentId: { in: docIds } }, { targetDocumentId: { in: docIds } }],
      },
      include: {
        sourceDocument: { select: { id: true, title: true } },
        targetDocument: { select: { id: true, title: true } },
      },
      orderBy: [{ relationshipType: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.legalTimelineEvent.findMany({
      where: { documentId: { in: docIds } },
      orderBy: [{ eventDate: 'asc' }, { pageNumber: 'asc' }],
    }),
    prisma.legalEntity.findMany({
      where: { documentId: { in: docIds } },
      orderBy: [{ type: 'asc' }, { value: 'asc' }],
    }),
    prisma.aIUsageLog.findMany({
      where: {
        documentId: { in: docIds },
        kind: { in: ['ENTITY', 'TIMELINE'] },
        success: true,
      },
      select: { documentId: true, kind: true },
    }),
  ]);

  const extractedDocs = new Set(usageLogs.map((u) => `${u.documentId}:${u.kind}`));
  const unextractedDocumentIds = readyDocs
    .filter(
      (doc) =>
        !extractedDocs.has(`${doc.id}:ENTITY`) &&
        !entityRows.some((e) => e.documentId === doc.id) &&
        !timelineRows.some((t) => t.documentId === doc.id),
    )
    .map((doc) => doc.id);

  // Aggregate LegalEntity rows by type + normalized key across all project judgments
  const entityMap = new Map<string, { type: EntityType; value: string; count: number; docs: Map<string, Set<number>> }>();
  for (const row of entityRows) {
    const clean = row.value.trim();
    if (!clean) continue;
    const norm = (row.normalizedValue ?? clean).trim().toLowerCase();
    const key = `${row.type}:${norm}`;
    let entry = entityMap.get(key);
    if (!entry) {
      entry = { type: row.type, value: clean, count: 0, docs: new Map() };
      entityMap.set(key, entry);
    }
    entry.count += 1;
    let pages = entry.docs.get(row.documentId);
    if (!pages) {
      pages = new Set<number>();
      entry.docs.set(row.documentId, pages);
    }
    if (row.pageNumber !== null) pages.add(row.pageNumber);
  }

  const entities: MatterEntitySummary[] = Array.from(entityMap.entries())
    .map(([key, item]) => ({
      key,
      type: item.type,
      value: item.value,
      count: item.count,
      documents: Array.from(item.docs.entries()).map(([id, pages]) => ({
        id,
        title: docTitleMap.get(id) ?? 'Judgment',
        pages: Array.from(pages).sort((a, b) => a - b),
      })),
    }))
    .sort((a, b) => b.documents.length - a.documents.length || b.count - a.count)
    .slice(0, 150);

  const precedents = relationships.map((rel) => ({
    id: rel.id,
    sourceDocumentId: rel.sourceDocumentId,
    sourceDocumentTitle: rel.sourceDocument.title,
    citedCaseName: rel.citedCaseName,
    citedCaseNumber: rel.citedCaseNumber,
    relationshipType: rel.relationshipType,
    pageNumber: rel.pageNumber,
    evidenceExcerpt: rel.evidenceExcerpt,
    linkedDocumentId: rel.targetDocumentId,
    linkedDocumentTitle: rel.targetDocument?.title ?? null,
    withinProject: Boolean(rel.targetDocumentId && docIdSet.has(rel.targetDocumentId)),
  }));

  const conflictsCount = precedents.filter(
    (p) => p.relationshipType === 'DISTINGUISHES' || p.relationshipType === 'OVERRULES',
  ).length;
  const internalLinkCount = precedents.filter((p) => p.withinProject).length;

  return {
    projectId,
    documentCount: readyDocs.length,
    unextractedDocumentIds,
    precedents,
    conflictsCount,
    internalLinkCount,
    timeline: timelineRows.map((ev) => ({
      id: ev.id,
      documentId: ev.documentId,
      documentTitle: docTitleMap.get(ev.documentId) ?? 'Judgment',
      eventDate: ev.eventDate,
      dateText: ev.dateText,
      description: ev.description,
      pageNumber: ev.pageNumber,
      sourceExcerpt: ev.sourceExcerpt,
    })),
    entities,
    chatSessions: project.chatSessions.map((s) => ({
      id: s.id,
      title: s.title,
      messageCount: s._count.messages,
      documentCount: s._count.documents,
      lastMessage: s.messages[0]?.content.slice(0, 160) ?? null,
      updatedAt: s.updatedAt,
    })),
    comparisons: project.comparisons.map((c) => {
      const compObj = c.comparison as { similarities?: unknown[]; differences?: unknown[]; conflicts?: unknown[] } | null;
      return {
        id: c.id,
        title: c.title,
        focus: c.focus,
        documentIds: c.documentIds,
        documentTitles: c.documentTitles,
        version: c.version,
        provider: c.provider,
        model: c.model,
        similarityCount: Array.isArray(compObj?.similarities) ? compObj.similarities.length : 0,
        differenceCount: Array.isArray(compObj?.differences) ? compObj.differences.length : 0,
        conflictCount: Array.isArray(compObj?.conflicts) ? compObj.conflicts.length : 0,
        createdAt: c.createdAt,
      };
    }),
  };
}

export async function refreshProjectIntelligence(userId: string, projectId: string) {
  await assertProjectAccess(userId, projectId, 'EDITOR');
  const links = await prisma.researchProjectDocument.findMany({
    where: { projectId },
    include: {
      document: {
        select: { id: true, ownerId: true, status: true, processedAt: true },
      },
    },
  });

  const readyDocs = links
    .map((l) => l.document)
    .filter((d) => d.status === 'PROCESSED' || (d.status === 'ARCHIVED' && Boolean(d.processedAt)));

  let processedCount = 0;
  for (const doc of readyDocs) {
    await Promise.all([
      getEntities(doc.ownerId, doc.id),
      getTimeline(doc.ownerId, doc.id),
      getPrecedents(doc.ownerId, doc.id),
    ]);
    processedCount += 1;
  }

  const matter = await getProjectMatterIntelligence(userId, projectId);
  return { processedCount, ...matter };
}

export async function linkResourceToProject(
  userId: string,
  projectId: string,
  input: { chatSessionId?: string; comparisonId?: string; action?: 'attach' | 'detach' },
) {
  await assertProjectAccess(userId, projectId, 'EDITOR');
  const attach = (input.action ?? 'attach') === 'attach';

  if (input.chatSessionId) {
    const session = await prisma.chatSession.findFirst({
      where: { id: input.chatSessionId, ownerId: userId },
    });
    if (!session) throw new NotFoundError('Conversation');
    await prisma.chatSession.update({
      where: { id: session.id },
      data: { projectId: attach ? projectId : null },
    });
  }

  if (input.comparisonId) {
    const comp = await prisma.judgmentComparison.findFirst({
      where: { id: input.comparisonId, ownerId: userId },
    });
    if (!comp) throw new NotFoundError('Comparison');
    await prisma.judgmentComparison.update({
      where: { id: comp.id },
      data: { projectId: attach ? projectId : null },
    });
  }

  if (!input.chatSessionId && !input.comparisonId) {
    throw new ValidationError('Provide a conversation or comparison to link');
  }

  return getProjectMatterIntelligence(userId, projectId);
}
