import type { EntityType, RelationshipType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { aiClient } from '../../services/aiClient.service';
import type { SummaryPayload } from '../../services/ai.types';
import { sampleDocumentEvidence, assertOwnedDocuments } from '../../services/retrieval.service';
import {
  applySummaryCitations,
  createCitationMapper,
  inferSupportingChunkIds,
  normalizeStoredSummary,
  sanitizeReadableResponse,
  verifyCitations,
  type VerifiedCitation,
} from '../../services/citation.service';
import { logAIUsage } from '../../services/usage.service';
import { NotFoundError, ValidationError } from '../../utils/errors';

const ENTITY_TYPES: EntityType[] = [
  'COURT',
  'JUDGE',
  'PARTY',
  'ACT',
  'SECTION',
  'LEGAL_PROVISION',
  'CASE_REFERENCE',
  'DATE',
  'STATUTE',
  'OTHER',
];

async function ownedProcessedDocument(userId: string, documentId: string) {
  const doc = await prisma.document.findFirst({
    where: { id: documentId, ownerId: userId, deletedAt: null },
    select: { id: true, title: true, status: true, processedAt: true, summary: true },
  });
  if (!doc) throw new NotFoundError('Document');
  const ready = doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt));
  if (!ready) {
    throw new ValidationError('This judgment must be processed before it can be analysed');
  }
  return doc;
}

function applyComparisonCitations(
  rawComparison: {
    cases: Array<{
      documentId: string;
      title: string;
      facts: string;
      legalIssues: string[];
      arguments: string;
      reasoning: string;
      provisions: string[];
      decision: string;
    }>;
    similarities: string[];
    differences: string[];
    conflicts: string[];
    conclusion: string;
  },
  rawCitations: VerifiedCitation[],
) {
  const mapper = createCitationMapper(rawCitations);
  const cleanText = (v: string) => sanitizeReadableResponse(mapper.replace(v));
  const cleanList = (arr: string[]) => arr.map((item) => cleanText(item)).filter(Boolean);

  const comparison = {
    cases: rawComparison.cases.map((c) => ({
      ...c,
      facts: cleanText(c.facts || ''),
      legalIssues: cleanList(c.legalIssues || []),
      arguments: cleanText(c.arguments || ''),
      reasoning: cleanText(c.reasoning || ''),
      provisions: cleanList(c.provisions || []),
      decision: cleanText(c.decision || ''),
    })),
    similarities: cleanList(rawComparison.similarities || []),
    differences: cleanList(rawComparison.differences || []),
    conflicts: cleanList(rawComparison.conflicts || []),
    conclusion: cleanText(rawComparison.conclusion || ''),
  };
  const ordered = mapper.orderedCitations();
  return {
    comparison,
    citations: ordered.length > 0 ? ordered : rawCitations,
  };
}

export async function generateSummary(userId: string, documentId: string, refresh = false) {
  const doc = await ownedProcessedDocument(userId, documentId);
  if (doc.summary && !refresh) {
    const cached = doc.summary as Partial<SummaryPayload> & { citations?: VerifiedCitation[] };
    let cachedCitations = Array.isArray(cached.citations) ? cached.citations : [];
    if (cachedCitations.length === 0) {
      const evidence = await sampleDocumentEvidence(userId, documentId, 40);
      const inferredIds = inferSupportingChunkIds(JSON.stringify(cached), evidence, 6);
      if (inferredIds.length > 0) {
        cachedCitations = (await verifyCitations(inferredIds, evidence, userId)).citations;
      }
    }
    const normalized = applySummaryCitations(cached, cachedCitations);
    return normalizeStoredSummary({
      ...normalized.summary,
      citations: normalized.citations,
      insufficientEvidence: false,
    }) as Record<string, unknown>;
  }

  const evidence = await sampleDocumentEvidence(userId, documentId, 40);
  if (evidence.length === 0) {
    throw new ValidationError('No extracted passages are available for this judgment');
  }

  const startedAt = Date.now();
  let result;
  try {
    result = await aiClient.summarize(doc.title, evidence);
  } catch (err) {
    await logAIUsage({
      userId,
      documentId,
      kind: 'SUMMARY',
      provider: 'unavailable',
      model: 'none',
      latencyMs: Date.now() - startedAt,
      success: false,
      error: err instanceof Error ? err.message : 'Summary failed',
    });
    throw err;
  }

  const citedIds =
    result.citedChunkIds.length > 0
      ? result.citedChunkIds
      : inferSupportingChunkIds(JSON.stringify(result.summary), evidence, 6);
  const verification = await verifyCitations(citedIds, evidence, userId);
  const formatted = applySummaryCitations(result.summary, verification.citations);
  const summary = {
    ...formatted.summary,
    citations: formatted.citations,
    insufficientEvidence: false,
    generatedAt: new Date().toISOString(),
  };

  await prisma.document.update({
    where: { id: documentId },
    data: {
      summary: summary as never,
      keyIssues: (Array.isArray(formatted.summary.legalIssues) ? formatted.summary.legalIssues : []).slice(0, 20),
      decision: typeof formatted.summary.decision === 'string' ? formatted.summary.decision.slice(0, 5000) : null,
    },
  });

  await logAIUsage({
    userId,
    documentId,
    kind: 'SUMMARY',
    provider: result.provider,
    model: result.model,
    usage: result.usage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  return summary;
}

export async function compareDocuments(userId: string, documentIds: string[], focus?: string) {
  if (documentIds.length < 2) throw new ValidationError('Select at least two judgments to compare');
  if (documentIds.length > 4) throw new ValidationError('You can compare at most four judgments at once');
  const owned = await assertOwnedDocuments(userId, documentIds);
  const notReady = owned.filter(
    (d) => d.status !== 'PROCESSED' && !(d.status === 'ARCHIVED' && Boolean(d.processedAt)),
  );
  if (notReady.length > 0) {
    throw new ValidationError(`These judgments are not processed yet: ${notReady.map((d) => d.title).join(', ')}`);
  }

  const documents = [];
  const candidates = [];
  for (const id of documentIds) {
    const evidence = await sampleDocumentEvidence(userId, id, 30);
    if (evidence.length === 0) throw new ValidationError('One of the selected judgments has no passages');
    const doc = owned.find((d) => d.id === id);
    documents.push({ id, title: doc?.title ?? 'Untitled judgment', chunks: evidence });
    candidates.push(...evidence);
  }

  const startedAt = Date.now();
  const result = await aiClient.compare(documents, focus);
  const citedIds =
    result.citedChunkIds.length > 0
      ? result.citedChunkIds
      : inferSupportingChunkIds(JSON.stringify(result.comparison), candidates, 8);
  const verification = await verifyCitations(citedIds, candidates, userId);
  const formatted = applyComparisonCitations(result.comparison, verification.citations);

  await logAIUsage({
    userId,
    kind: 'COMPARISON',
    provider: result.provider,
    model: result.model,
    usage: result.usage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  return {
    comparison: formatted.comparison,
    citations: formatted.citations,
    insufficientEvidence: false,
    generatedAt: new Date().toISOString(),
  };
}

function evidenceIndex(
  evidence: Array<{ id: string; pageNumber: number; paragraphNumber?: number | null }>,
) {
  return new Map(evidence.map((e) => [e.id.toLowerCase(), e]));
}

export async function extractEntities(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const evidence = await sampleDocumentEvidence(userId, documentId, 250);
  if (evidence.length === 0) throw new ValidationError('No extracted passages are available');

  const startedAt = Date.now();
  const result = await aiClient.entities(evidence);
  const index = evidenceIndex(evidence);

  const rows = result.entities
    .filter((e) => typeof e.value === 'string' && e.value.trim().length > 1)
    .slice(0, 300)
    .map((entity) => {
      const chunk = entity.chunkId ? index.get(entity.chunkId.toLowerCase()) : undefined;
      const type = (ENTITY_TYPES as string[]).includes(entity.type) ? (entity.type as EntityType) : 'OTHER';
      return {
        documentId,
        type,
        value: entity.value.trim().slice(0, 500),
        normalizedValue: entity.normalizedValue?.slice(0, 500) ?? null,
        pageNumber: chunk?.pageNumber ?? null,
        paragraphNumber: chunk?.paragraphNumber ?? null,
        confidence: typeof entity.confidence === 'number' ? Math.min(1, Math.max(0, entity.confidence)) : null,
        metadata: { chunkId: chunk?.id ?? null } as never,
      };
    });

  await prisma.$transaction([
    prisma.legalEntity.deleteMany({ where: { documentId } }),
    ...(rows.length > 0 ? [prisma.legalEntity.createMany({ data: rows })] : []),
  ]);

  await logAIUsage({
    userId,
    documentId,
    kind: 'ENTITY',
    provider: result.provider,
    model: 'precedents-v1',
    usage: result.usage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  return {
    documentId,
    documentTitle: doc.title,
    entities: rows.map((r) => ({
      type: r.type,
      value: r.value,
      normalizedValue: r.normalizedValue,
      pageNumber: r.pageNumber,
      paragraphNumber: r.paragraphNumber,
      confidence: r.confidence,
    })),
    generated: true,
  };
}

export async function getEntities(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  let entities = await prisma.legalEntity.findMany({
    where: { documentId },
    orderBy: [{ type: 'asc' }, { pageNumber: 'asc' }, { value: 'asc' }],
  });
  let generated = entities.length > 0;

  if (entities.length === 0) {
    const priorAttempt = await prisma.aIUsageLog.findFirst({
      where: {
        documentId,
        kind: 'ENTITY',
        model: { not: 'precedents-v1' },
        success: true,
      },
      select: { id: true },
    });
    if (!priorAttempt) {
      const extracted = await extractEntities(userId, documentId);
      entities = await prisma.legalEntity.findMany({
        where: { documentId },
        orderBy: [{ type: 'asc' }, { pageNumber: 'asc' }, { value: 'asc' }],
      });
      generated = extracted.generated;
    } else {
      generated = true;
    }
  }

  return {
    documentId,
    documentTitle: doc.title,
    entities: entities.map((e) => ({
      id: e.id,
      type: e.type,
      value: e.value,
      normalizedValue: e.normalizedValue,
      pageNumber: e.pageNumber,
      paragraphNumber: e.paragraphNumber,
      confidence: e.confidence,
    })),
    generated,
  };
}

export async function extractTimeline(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const evidence = await sampleDocumentEvidence(userId, documentId, 250);
  if (evidence.length === 0) throw new ValidationError('No extracted passages are available');

  const startedAt = Date.now();
  const result = await aiClient.timeline(evidence);
  const index = evidenceIndex(evidence);

  const rows = result.events
    .filter((e) => typeof e.description === 'string' && e.description.trim().length > 2)
    .slice(0, 200)
    .map((event) => {
      const chunk = event.chunkId ? index.get(event.chunkId.toLowerCase()) : undefined;
      let eventDate: Date | null = null;
      if (event.eventDate) {
        const parsed = new Date(event.eventDate);
        if (!Number.isNaN(parsed.getTime())) eventDate = parsed;
      }
      return {
        documentId,
        eventDate,
        dateText: event.dateText?.slice(0, 120) ?? null,
        description: event.description.trim().slice(0, 2000),
        pageNumber: chunk?.pageNumber ?? null,
        sourceExcerpt: chunk ? evidence.find((e) => e.id === chunk.id)?.text.slice(0, 800) ?? null : null,
      };
    })
    .filter((e) => e.dateText || e.eventDate);

  await prisma.$transaction([
    prisma.legalTimelineEvent.deleteMany({ where: { documentId } }),
    ...(rows.length > 0 ? [prisma.legalTimelineEvent.createMany({ data: rows })] : []),
  ]);

  await logAIUsage({
    userId,
    documentId,
    kind: 'TIMELINE',
    provider: result.provider,
    model: result.model,
    usage: result.usage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  return { documentId, documentTitle: doc.title, events: rows };
}

export async function getTimeline(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const events = await prisma.legalTimelineEvent.findMany({
    where: { documentId },
    orderBy: [{ eventDate: 'asc' }, { pageNumber: 'asc' }],
  });
  return {
    documentId,
    documentTitle: doc.title,
    events: events.map((e) => ({
      id: e.id,
      eventDate: e.eventDate,
      dateText: e.dateText,
      description: e.description,
      pageNumber: e.pageNumber,
      sourceExcerpt: e.sourceExcerpt,
    })),
    generated: events.length > 0,
  };
}

/** Precedent analysis is limited to case references explicitly present in the text. */
export async function analysePrecedents(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const evidence = await sampleDocumentEvidence(userId, documentId, 250);
  const startedAt = Date.now();
  const result = await aiClient.entities(evidence);
  const index = evidenceIndex(evidence);

  const references = result.entities
    .filter((e) => e.type === 'CASE_REFERENCE' && typeof e.value === 'string')
    .slice(0, 100)
    .map((e) => {
      const chunk = e.chunkId ? index.get(e.chunkId.toLowerCase()) : undefined;
      return {
        citedCaseName: e.value.trim().slice(0, 500),
        pageNumber: chunk?.pageNumber ?? null,
        evidenceExcerpt: chunk?.id ? evidence.find((x) => x.id === chunk.id)?.text.slice(0, 800) ?? null : null,
        confidence: typeof e.confidence === 'number' ? e.confidence : null,
      };
    });

  // Link references to documents already in the user's library when names match.
  const library = await prisma.document.findMany({
    where: { ownerId: userId, deletedAt: null, id: { not: documentId } },
    select: { id: true, title: true, metadata: { select: { caseNumber: true } } },
  });

  await prisma.caseRelationship.deleteMany({ where: { sourceDocumentId: documentId } });
  const created = [];
  for (const ref of references) {
    const normalized = ref.citedCaseName.toLowerCase().replace(/[^a-z0-9 ]/g, '').slice(0, 60);
    const match = library.find((d) => {
      const title = d.title.toLowerCase().replace(/[^a-z0-9 ]/g, '');
      return normalized.length > 8 && title.includes(normalized.slice(0, 40));
    });
    const relationship: RelationshipType = 'CITES';
    const row = await prisma.caseRelationship.create({
      data: {
        sourceDocumentId: documentId,
        targetDocumentId: match?.id ?? null,
        citedCaseName: ref.citedCaseName,
        relationshipType: relationship,
        pageNumber: ref.pageNumber,
        evidenceExcerpt: ref.evidenceExcerpt,
        confidence: ref.confidence,
      },
    });
    created.push(row);
  }

  await logAIUsage({
    userId,
    documentId,
    kind: 'ENTITY',
    provider: result.provider,
    model: 'precedents-v1',
    usage: result.usage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  return {
    documentId,
    documentTitle: doc.title,
    relationships: created.map((r) => ({
      id: r.id,
      citedCaseName: r.citedCaseName,
      relationshipType: r.relationshipType,
      pageNumber: r.pageNumber,
      evidenceExcerpt: r.evidenceExcerpt,
      linkedDocumentId: r.targetDocumentId,
      note: r.targetDocumentId ? 'Matched to a judgment in your library' : 'Referenced case (not in your library)',
    })),
    disclaimer:
      'Relationships are limited to references found in the document text. This analysis does not determine whether a judgment is binding, overruled or distinguished.',
  };
}

export async function getPrecedents(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  let relationships = await prisma.caseRelationship.findMany({
    where: { sourceDocumentId: documentId },
    orderBy: { createdAt: 'asc' },
    include: { targetDocument: { select: { id: true, title: true } } },
  });
  if (relationships.length === 0) {
    const priorAttempt = await prisma.aIUsageLog.findFirst({
      where: {
        documentId,
        kind: 'ENTITY',
        model: 'precedents-v1',
        success: true,
      },
      select: { id: true },
    });
    if (!priorAttempt) {
      await analysePrecedents(userId, documentId);
      relationships = await prisma.caseRelationship.findMany({
        where: { sourceDocumentId: documentId },
        orderBy: { createdAt: 'asc' },
        include: { targetDocument: { select: { id: true, title: true } } },
      });
    }
  }
  return {
    documentId,
    documentTitle: doc.title,
    relationships: relationships.map((r) => ({
      id: r.id,
      citedCaseName: r.citedCaseName,
      relationshipType: r.relationshipType,
      pageNumber: r.pageNumber,
      evidenceExcerpt: r.evidenceExcerpt,
      linkedDocumentId: r.targetDocumentId,
      linkedDocumentTitle: r.targetDocument?.title ?? null,
    })),
  };
}

export async function analysisOverview(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const [entities, events, relationships] = await Promise.all([
    prisma.legalEntity.count({ where: { documentId } }),
    prisma.legalTimelineEvent.count({ where: { documentId } }),
    prisma.caseRelationship.count({ where: { sourceDocumentId: documentId } }),
  ]);
  return {
    documentId,
    documentTitle: doc.title,
    hasSummary: Boolean(doc.summary),
    counts: { entities, events, relationships },
  };
}

export { ENTITY_TYPES };
