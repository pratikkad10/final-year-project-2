import type { EntityType, RelationshipType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { aiClient } from '../../services/aiClient.service';
import type { AIUsage, ComparisonResult, SummaryPayload, SummaryResult } from '../../services/ai.types';
import { listAllDocumentEvidence, sampleDocumentEvidence, assertOwnedDocuments } from '../../services/retrieval.service';
import { paginated } from '../../utils/http';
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

async function hydrateCachedSummary(
  userId: string,
  documentId: string,
  rawSummary: unknown,
): Promise<Record<string, unknown>> {
  const cached = rawSummary as Partial<SummaryPayload> & { citations?: VerifiedCitation[] };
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

async function persistGeneratedSummary(
  userId: string,
  documentId: string,
  result: SummaryResult,
  evidence: Awaited<ReturnType<typeof sampleDocumentEvidence>>,
  startedAt: number,
) {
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

export async function generateSummary(userId: string, documentId: string, refresh = false) {
  const doc = await ownedProcessedDocument(userId, documentId);
  if (doc.summary && !refresh) {
    return hydrateCachedSummary(userId, documentId, doc.summary);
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

  return persistGeneratedSummary(userId, documentId, result, evidence, startedAt);
}

export async function streamSummary(
  userId: string,
  documentId: string,
  refresh: boolean,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
) {
  const doc = await ownedProcessedDocument(userId, documentId);
  if (doc.summary && !refresh) {
    const cached = await hydrateCachedSummary(userId, documentId, doc.summary);
    onEvent('done', cached);
    return cached;
  }

  onEvent('stage', { stage: 'sampling', message: 'Sampling passages across the judgment...' });
  const evidence = await sampleDocumentEvidence(userId, documentId, 40);
  if (evidence.length === 0) {
    throw new ValidationError('No extracted passages are available for this judgment');
  }

  const startedAt = Date.now();
  let finalResult: SummaryResult | null = null;
  try {
    for await (const ev of aiClient.streamSummary(doc.title, evidence, signal)) {
      if (ev.event === 'stage' || ev.event === 'partial') {
        onEvent(ev.event, ev.data);
      } else if (ev.event === 'done') {
        finalResult = ev.data as unknown as SummaryResult;
      } else if (ev.event === 'error') {
        throw new Error(String(ev.data.message ?? 'Summary streaming failed'));
      }
    }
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

  if (!finalResult) {
    throw new Error('The AI service did not complete the summary');
  }

  const summary = await persistGeneratedSummary(userId, documentId, finalResult, evidence, startedAt);
  onEvent('done', summary as unknown as Record<string, unknown>);
  return summary;
}

function shortenTitle(value: string, maxLength = 54): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 3).trimEnd()}...`;
}

function buildComparisonTitle(titles: string[]): string {
  if (titles.length === 0) return 'Judgment comparison';
  if (titles.length === 1) return shortenTitle(titles[0], 90);
  if (titles.length === 2) return `${shortenTitle(titles[0], 54)} vs ${shortenTitle(titles[1], 54)}`;
  return `${shortenTitle(titles[0], 42)} vs ${shortenTitle(titles[1], 42)} (+${titles.length - 2} more)`;
}

async function prepareComparisonInputs(userId: string, documentIds: string[]) {
  const uniqueIds = Array.from(new Set(documentIds));
  if (uniqueIds.length < 2) throw new ValidationError('Select at least two judgments to compare');
  if (uniqueIds.length > 4) throw new ValidationError('You can compare at most four judgments at once');
  const owned = await assertOwnedDocuments(userId, uniqueIds);
  const notReady = owned.filter(
    (d) => d.status !== 'PROCESSED' && !(d.status === 'ARCHIVED' && Boolean(d.processedAt)),
  );
  if (notReady.length > 0) {
    throw new ValidationError(`These judgments are not processed yet: ${notReady.map((d) => d.title).join(', ')}`);
  }

  const documents = [];
  const candidates = [];
  const documentTitles: string[] = [];
  for (const id of uniqueIds) {
    const evidence = await sampleDocumentEvidence(userId, id, 30);
    if (evidence.length === 0) throw new ValidationError('One of the selected judgments has no passages');
    const doc = owned.find((d) => d.id === id);
    const title = doc?.title ?? 'Untitled judgment';
    documentTitles.push(title);
    documents.push({ id, title, chunks: evidence });
    candidates.push(...evidence);
  }
  return { documentIds: uniqueIds, documentTitles, documents, candidates };
}

async function finalizeComparison(
  userId: string,
  result: ComparisonResult,
  candidates: Awaited<ReturnType<typeof sampleDocumentEvidence>>,
  startedAt: number,
  meta: { documentIds: string[]; documentTitles: string[]; focus?: string },
) {
  const citedIds =
    result.citedChunkIds.length > 0
      ? result.citedChunkIds
      : inferSupportingChunkIds(JSON.stringify(result.comparison), candidates, 8);
  const verification = await verifyCitations(citedIds, candidates, userId);
  const formatted = applyComparisonCitations(result.comparison, verification.citations);
  const normalizedFocus = meta.focus?.trim() ? meta.focus.trim() : null;

  const saved = await prisma.judgmentComparison.create({
    data: {
      ownerId: userId,
      title: buildComparisonTitle(meta.documentTitles),
      focus: normalizedFocus,
      documentIds: meta.documentIds,
      documentTitles: meta.documentTitles,
      comparison: formatted.comparison as never,
      citations: formatted.citations as never,
      insufficientEvidence: false,
    },
  });

  await logAIUsage({
    userId,
    kind: 'COMPARISON',
    provider: result.provider,
    model: result.model,
    usage: result.usage as AIUsage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  return {
    id: saved.id,
    title: saved.title,
    focus: saved.focus,
    documentIds: saved.documentIds,
    documentTitles: saved.documentTitles,
    availableDocumentIds: saved.documentIds,
    comparison: formatted.comparison,
    citations: formatted.citations,
    insufficientEvidence: saved.insufficientEvidence,
    generatedAt: saved.createdAt.toISOString(),
    createdAt: saved.createdAt.toISOString(),
    updatedAt: saved.updatedAt.toISOString(),
  };
}

export async function compareDocuments(userId: string, documentIds: string[], focus?: string) {
  const { documentIds: resolvedIds, documentTitles, documents, candidates } = await prepareComparisonInputs(
    userId,
    documentIds,
  );
  const startedAt = Date.now();
  const result = await aiClient.compare(documents, focus);
  return finalizeComparison(userId, result, candidates, startedAt, {
    documentIds: resolvedIds,
    documentTitles,
    focus,
  });
}

export async function streamComparison(
  userId: string,
  documentIds: string[],
  focus: string | undefined,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
) {
  onEvent('stage', { stage: 'sampling', message: `Loading passages from ${documentIds.length} judgments...` });
  const { documentIds: resolvedIds, documentTitles, documents, candidates } = await prepareComparisonInputs(
    userId,
    documentIds,
  );

  const startedAt = Date.now();
  let finalResult: ComparisonResult | null = null;
  try {
    for await (const ev of aiClient.streamCompare(documents, focus, signal)) {
      if (ev.event === 'stage' || ev.event === 'partial') {
        onEvent(ev.event, ev.data);
      } else if (ev.event === 'done') {
        finalResult = ev.data as unknown as ComparisonResult;
      } else if (ev.event === 'error') {
        throw new Error(String(ev.data.message ?? 'Comparison streaming failed'));
      }
    }
  } catch (err) {
    await logAIUsage({
      userId,
      kind: 'COMPARISON',
      provider: 'unavailable',
      model: 'none',
      latencyMs: Date.now() - startedAt,
      success: false,
      error: err instanceof Error ? err.message : 'Comparison failed',
    });
    throw err;
  }

  if (!finalResult) {
    throw new Error('The AI service did not complete the comparison');
  }

  const comparison = await finalizeComparison(userId, finalResult, candidates, startedAt, {
    documentIds: resolvedIds,
    documentTitles,
    focus,
  });
  onEvent('done', comparison as unknown as Record<string, unknown>);
  return comparison;
}

export async function listComparisons(
  userId: string,
  options: { page: number; limit: number; skip: number; take: number; query?: string },
) {
  const search = options.query?.trim();
  const where = {
    ownerId: userId,
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: 'insensitive' as const } },
            { focus: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.judgmentComparison.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: options.skip,
      take: options.take,
      select: {
        id: true,
        title: true,
        focus: true,
        documentIds: true,
        documentTitles: true,
        comparison: true,
        citations: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.judgmentComparison.count({ where }),
  ]);

  const items = rows.map((row) => {
    const rawComparison = row.comparison as Partial<{
      cases: unknown[];
      similarities: unknown[];
      differences: unknown[];
      conflicts: unknown[];
    }> | null;
    const rawCitations = Array.isArray(row.citations) ? row.citations : [];
    return {
      id: row.id,
      title: row.title,
      focus: row.focus,
      documentIds: row.documentIds,
      documentTitles: row.documentTitles,
      caseCount: Array.isArray(rawComparison?.cases) ? rawComparison.cases.length : row.documentIds.length,
      similarityCount: Array.isArray(rawComparison?.similarities) ? rawComparison.similarities.length : 0,
      differenceCount: Array.isArray(rawComparison?.differences) ? rawComparison.differences.length : 0,
      conflictCount: Array.isArray(rawComparison?.conflicts) ? rawComparison.conflicts.length : 0,
      citationCount: rawCitations.length,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });

  return paginated(items, total, options.page, options.limit);
}

export async function getComparison(userId: string, comparisonId: string) {
  const row = await prisma.judgmentComparison.findFirst({
    where: { id: comparisonId, ownerId: userId },
  });
  if (!row) throw new NotFoundError('Comparison');

  const docs =
    row.documentIds.length > 0
      ? await prisma.document.findMany({
          where: { id: { in: row.documentIds }, ownerId: userId, deletedAt: null },
          select: { id: true, status: true, processedAt: true },
        })
      : [];
  const readyIds = new Set(
    docs
      .filter((d) => d.status === 'PROCESSED' || (d.status === 'ARCHIVED' && Boolean(d.processedAt)))
      .map((d) => d.id),
  );

  return {
    id: row.id,
    title: row.title,
    focus: row.focus,
    documentIds: row.documentIds,
    documentTitles: row.documentTitles,
    availableDocumentIds: row.documentIds.filter((id) => readyIds.has(id)),
    comparison: row.comparison as unknown as ComparisonResult['comparison'],
    citations: Array.isArray(row.citations) ? (row.citations as unknown as VerifiedCitation[]) : [],
    insufficientEvidence: row.insufficientEvidence,
    generatedAt: row.createdAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteComparison(userId: string, comparisonId: string) {
  const result = await prisma.judgmentComparison.deleteMany({
    where: { id: comparisonId, ownerId: userId },
  });
  if (result.count === 0) throw new NotFoundError('Comparison');
}

export async function clearComparisons(userId: string) {
  const result = await prisma.judgmentComparison.deleteMany({
    where: { ownerId: userId },
  });
  return { deleted: result.count };
}

function evidenceIndex<T extends { id: string }>(evidence: T[]) {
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

const pendingTimelines = new Map<string, Promise<Awaited<ReturnType<typeof runTimelineExtraction>>>>();

function mapTimelineRow(e: {
  id: string;
  eventDate: Date | null;
  dateText: string | null;
  description: string;
  pageNumber: number | null;
  sourceExcerpt: string | null;
}) {
  return {
    id: e.id,
    eventDate: e.eventDate,
    dateText: e.dateText,
    description: e.description,
    pageNumber: e.pageNumber,
    sourceExcerpt: e.sourceExcerpt,
  };
}

async function fetchStoredTimeline(documentId: string) {
  return prisma.legalTimelineEvent.findMany({
    where: { documentId },
    orderBy: [{ eventDate: 'asc' }, { pageNumber: 'asc' }],
  });
}

function extractSourceSnippet(chunkText: string | undefined, needle: string | null | undefined): string | null {
  if (!chunkText) return null;
  const cleaned = chunkText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (cleaned.length <= 420) return cleaned;

  const target = needle?.trim();
  if (target) {
    const idx = cleaned.toLowerCase().indexOf(target.toLowerCase());
    if (idx !== -1) {
      const start = Math.max(0, idx - 160);
      const end = Math.min(cleaned.length, idx + target.length + 240);
      const prefix = start > 0 ? '...' : '';
      const suffix = end < cleaned.length ? '...' : '';
      return `${prefix}${cleaned.slice(start, end).trim()}${suffix}`;
    }
  }
  return `${cleaned.slice(0, 420).trim()}...`;
}

async function runTimelineExtraction(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const evidence = await listAllDocumentEvidence(userId, documentId);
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
        pageNumber: chunk?.pageNumber ?? event.pageNumber ?? null,
        sourceExcerpt: extractSourceSnippet(chunk?.text, event.dateText ?? event.description.slice(0, 40)),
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

  const saved = await fetchStoredTimeline(documentId);
  return {
    documentId,
    documentTitle: doc.title,
    events: saved.map(mapTimelineRow),
    generated: true,
  };
}

export async function extractTimeline(userId: string, documentId: string) {
  const key = `${userId}:${documentId}`;
  const inFlight = pendingTimelines.get(key);
  if (inFlight) return inFlight;

  const task = runTimelineExtraction(userId, documentId).finally(() => {
    pendingTimelines.delete(key);
  });
  pendingTimelines.set(key, task);
  return task;
}

export async function getTimeline(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  let events = await fetchStoredTimeline(documentId);
  let generated = events.length > 0;

  if (events.length === 0) {
    const priorAttempt = await prisma.aIUsageLog.findFirst({
      where: { documentId, kind: 'TIMELINE', success: true },
      select: { id: true },
    });
    if (!priorAttempt) {
      return extractTimeline(userId, documentId);
    }
    generated = true;
  }

  return {
    documentId,
    documentTitle: doc.title,
    events: events.map(mapTimelineRow),
    generated,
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
