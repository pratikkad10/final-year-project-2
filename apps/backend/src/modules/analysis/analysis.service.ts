import crypto from 'node:crypto';
import type { EntityType, Prisma, RelationshipType } from '@prisma/client';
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
import { assertProjectAccess } from '../research/share.service';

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

function asJsonValue(value: unknown): Prisma.InputJsonValue {
  return value as unknown as Prisma.InputJsonValue;
}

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

function hasValidCachedSummary(rawSummary: unknown): boolean {
  if (!rawSummary || typeof rawSummary !== 'object') return false;
  const obj = rawSummary as Record<string, unknown>;
  return ['caseOverview', 'parties', 'facts', 'arguments', 'reasoning', 'decision'].some(
    (field) => typeof obj[field] === 'string' && obj[field].trim().length > 0,
  );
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

interface CachedSummaryMeta {
  cached: boolean;
  version: number;
  versionCount: number;
  versionId?: string | null;
  provider?: string | null;
  model?: string | null;
  generatedAt?: string | null;
}

async function hydrateCachedSummary(
  userId: string,
  documentId: string,
  rawSummary: unknown,
  storedCitations?: unknown,
  meta?: CachedSummaryMeta,
): Promise<Record<string, unknown>> {
  const cached = rawSummary as Partial<SummaryPayload> & {
    citations?: VerifiedCitation[];
    generatedAt?: string;
  };
  let cachedCitations = Array.isArray(storedCitations)
    ? (storedCitations as VerifiedCitation[])
    : Array.isArray(cached.citations)
      ? cached.citations
      : [];
  if (cachedCitations.length === 0) {
    const evidence = await sampleDocumentEvidence(userId, documentId, 40);
    const inferredIds = inferSupportingChunkIds(JSON.stringify(cached), evidence, 6);
    if (inferredIds.length > 0) {
      cachedCitations = (await verifyCitations(inferredIds, evidence, userId)).citations;
    }
  }
  const normalized = applySummaryCitations(cached, cachedCitations);
  const cleaned = normalizeStoredSummary({
    ...normalized.summary,
    citations: normalized.citations,
    insufficientEvidence: false,
  }) as Record<string, unknown>;

  return {
    ...cleaned,
    generatedAt: meta?.generatedAt ?? (typeof cached.generatedAt === 'string' ? cached.generatedAt : new Date().toISOString()),
    cached: meta?.cached ?? true,
    version: meta?.version ?? 1,
    versionCount: meta?.versionCount ?? 1,
    ...(meta?.versionId ? { versionId: meta.versionId } : {}),
    provider: meta?.provider ?? null,
    model: meta?.model ?? null,
  };
}

export async function getCachedSummary(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const summaryDelegate = prisma.judgmentSummary;

  if (summaryDelegate?.findFirst) {
    const [activeRow, totalCount] = await Promise.all([
      summaryDelegate.findFirst({
        where: { documentId, ownerId: userId, isActive: true },
        orderBy: { version: 'desc' },
      }),
      summaryDelegate.count({ where: { documentId, ownerId: userId } }),
    ]);

    const matchesSource =
      !activeRow?.sourceProcessedAt ||
      !doc.processedAt ||
      activeRow.sourceProcessedAt.getTime() === doc.processedAt.getTime();

    if (activeRow && matchesSource && hasValidCachedSummary(activeRow.summary)) {
      const hydrated = await hydrateCachedSummary(
        userId,
        documentId,
        activeRow.summary,
        activeRow.citations,
        {
          cached: true,
          version: activeRow.version,
          versionCount: totalCount || activeRow.version,
          versionId: activeRow.id,
          provider: activeRow.provider,
          model: activeRow.model,
          generatedAt: activeRow.createdAt.toISOString(),
        },
      );
      return { exists: true as const, summary: hydrated };
    }
  }

  if (doc.summary && hasValidCachedSummary(doc.summary)) {
    const hydrated = await hydrateCachedSummary(userId, documentId, doc.summary, undefined, {
      cached: true,
      version: 1,
      versionCount: 1,
    });

    if (summaryDelegate?.count && summaryDelegate.create) {
      const existingCount = await summaryDelegate.count({ where: { documentId, ownerId: userId } });
      if (existingCount === 0) {
        const rawCitations = Array.isArray(hydrated.citations) ? hydrated.citations : [];
        const created = await summaryDelegate.create({
          data: {
            ownerId: userId,
            documentId,
            version: 1,
            isActive: true,
            summary: asJsonValue(hydrated),
            citations: asJsonValue(rawCitations),
            insufficientEvidence: false,
            sourceProcessedAt: doc.processedAt,
          },
        });
        hydrated.versionId = created.id;
      }
    }

    return { exists: true as const, summary: hydrated };
  }

  return { exists: false as const, summary: null };
}

async function persistGeneratedSummary(
  userId: string,
  documentId: string,
  docProcessedAt: Date | null,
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
  const generatedAt = new Date().toISOString();
  const summary = {
    ...formatted.summary,
    citations: formatted.citations,
    insufficientEvidence: false,
    generatedAt,
  };

  const keyIssues = (Array.isArray(formatted.summary.legalIssues) ? formatted.summary.legalIssues : []).slice(0, 20);
  const decision = typeof formatted.summary.decision === 'string' ? formatted.summary.decision.slice(0, 5000) : null;

  let version = 1;
  let versionCount = 1;
  let versionId: string | null = null;
  const summaryDelegate = prisma.judgmentSummary;

  if (summaryDelegate?.findFirst && summaryDelegate.create && summaryDelegate.updateMany) {
    const latest = await summaryDelegate.findFirst({
      where: { documentId, ownerId: userId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    version = (latest?.version ?? 0) + 1;
    versionCount = version;
    versionId = crypto.randomUUID();

    await prisma.$transaction([
      summaryDelegate.updateMany({
        where: { documentId, ownerId: userId, isActive: true },
        data: { isActive: false },
      }),
      summaryDelegate.create({
        data: {
          id: versionId,
          ownerId: userId,
          documentId,
          version,
          isActive: true,
          summary: asJsonValue(summary),
          citations: asJsonValue(formatted.citations),
          insufficientEvidence: false,
          provider: result.provider,
          model: result.model,
          promptTokens: result.usage?.promptTokens ?? 0,
          completionTokens: result.usage?.completionTokens ?? 0,
          totalTokens: result.usage?.totalTokens ?? 0,
          sourceProcessedAt: docProcessedAt,
        },
      }),
      prisma.document.update({
        where: { id: documentId },
        data: {
          summary: asJsonValue(summary),
          keyIssues,
          decision,
        },
      }),
    ]);
    versionCount = await summaryDelegate.count({ where: { documentId, ownerId: userId } });
  } else {
    await prisma.document.update({
      where: { id: documentId },
      data: {
        summary: asJsonValue(summary),
        keyIssues,
        decision,
      },
    });
  }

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

  return {
    ...summary,
    cached: false,
    version,
    versionCount,
    ...(versionId ? { versionId } : {}),
    provider: result.provider,
    model: result.model,
  };
}

export async function generateSummary(userId: string, documentId: string, refresh = false) {
  if (!refresh) {
    const cached = await getCachedSummary(userId, documentId);
    if (cached.exists && cached.summary) {
      return cached.summary;
    }
  }

  const doc = await ownedProcessedDocument(userId, documentId);
  const evidence = await sampleDocumentEvidence(userId, documentId, 40);
  if (evidence.length === 0) {
    throw new ValidationError('No extracted passages are available for this judgment');
  }

  const startedAt = Date.now();
  let result: SummaryResult;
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

  return persistGeneratedSummary(userId, documentId, doc.processedAt, result, evidence, startedAt);
}

export async function streamSummary(
  userId: string,
  documentId: string,
  refresh: boolean,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
) {
  if (!refresh) {
    const cached = await getCachedSummary(userId, documentId);
    if (cached.exists && cached.summary) {
      onEvent('stage', { stage: 'cached', message: 'Loaded saved summary from database.' });
      onEvent('done', cached.summary);
      return cached.summary;
    }
  }

  const doc = await ownedProcessedDocument(userId, documentId);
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

  const summary = await persistGeneratedSummary(userId, documentId, doc.processedAt, finalResult, evidence, startedAt);
  onEvent('done', summary as unknown as Record<string, unknown>);
  return summary;
}

export async function listSummaries(
  userId: string,
  options: { page: number; limit: number; skip: number; take: number; query?: string },
) {
  const search = options.query?.trim();
  const where: Prisma.JudgmentSummaryWhereInput = {
    ownerId: userId,
    isActive: true,
    document: {
      deletedAt: null,
      scope: 'LIBRARY',
      ...(search ? { title: { contains: search, mode: 'insensitive' } } : {}),
    },
  };

  const [rows, total] = await Promise.all([
    prisma.judgmentSummary.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: options.skip,
      take: options.take,
      include: {
        document: {
          select: {
            id: true,
            title: true,
            status: true,
            metadata: { select: { court: true, caseNumber: true, decisionDate: true } },
            _count: { select: { summaries: true } },
          },
        },
      },
    }),
    prisma.judgmentSummary.count({ where }),
  ]);

  const items = rows.map((row) => {
    const raw = row.summary as Partial<SummaryPayload> | null;
    const citations = Array.isArray(row.citations) ? row.citations : [];
    const overview = typeof raw?.caseOverview === 'string' ? raw.caseOverview : '';
    const decision = typeof raw?.decision === 'string' ? raw.decision : '';
    const issueCount = Array.isArray(raw?.legalIssues) ? raw.legalIssues.length : 0;

    return {
      id: row.id,
      documentId: row.documentId,
      documentTitle: row.document.title,
      court: row.document.metadata?.court ?? null,
      caseNumber: row.document.metadata?.caseNumber ?? null,
      decisionDate: row.document.metadata?.decisionDate ? row.document.metadata.decisionDate.toISOString() : null,
      version: row.version,
      versionCount: row.document._count.summaries,
      overviewPreview: overview.slice(0, 220),
      decisionPreview: decision.slice(0, 160),
      issueCount,
      citationCount: citations.length,
      provider: row.provider,
      model: row.model,
      totalTokens: row.totalTokens,
      createdAt: row.createdAt.toISOString(),
    };
  });

  return paginated(items, total, options.page, options.limit);
}

export async function getSummaryVersions(userId: string, documentId: string) {
  const doc = await ownedProcessedDocument(userId, documentId);
  const rows = await prisma.judgmentSummary.findMany({
    where: { documentId, ownerId: userId },
    orderBy: { version: 'desc' },
  });

  if (rows.length === 0 && doc.summary && hasValidCachedSummary(doc.summary)) {
    const cached = await getCachedSummary(userId, documentId);
    if (cached.exists) {
      const updatedRows = await prisma.judgmentSummary.findMany({
        where: { documentId, ownerId: userId },
        orderBy: { version: 'desc' },
      });
      return {
        documentId,
        documentTitle: doc.title,
        versions: updatedRows.map((row) => ({
          id: row.id,
          version: row.version,
          isActive: row.isActive,
          summary: normalizeStoredSummary(row.summary) as SummaryPayload & {
            citations: VerifiedCitation[];
            insufficientEvidence: boolean;
            generatedAt?: string;
          },
          citations: Array.isArray(row.citations) ? (row.citations as unknown as VerifiedCitation[]) : [],
          provider: row.provider,
          model: row.model,
          totalTokens: row.totalTokens,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    }
  }

  return {
    documentId,
    documentTitle: doc.title,
    versions: rows.map((row) => ({
      id: row.id,
      version: row.version,
      isActive: row.isActive,
      summary: normalizeStoredSummary(row.summary) as SummaryPayload & {
        citations: VerifiedCitation[];
        insufficientEvidence: boolean;
        generatedAt?: string;
      },
      citations: Array.isArray(row.citations) ? (row.citations as unknown as VerifiedCitation[]) : [],
      provider: row.provider,
      model: row.model,
      totalTokens: row.totalTokens,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function activateSummaryVersion(userId: string, documentId: string, versionId: string) {
  await ownedProcessedDocument(userId, documentId);
  const target = await prisma.judgmentSummary.findFirst({
    where: { id: versionId, documentId, ownerId: userId },
  });
  if (!target) throw new NotFoundError('Summary version');

  const rawSummary = target.summary as Partial<SummaryPayload>;
  const keyIssues = (Array.isArray(rawSummary.legalIssues) ? rawSummary.legalIssues : []).slice(0, 20);
  const decision = typeof rawSummary.decision === 'string' ? rawSummary.decision.slice(0, 5000) : null;

  await prisma.$transaction([
    prisma.judgmentSummary.updateMany({
      where: { documentId, ownerId: userId, isActive: true },
      data: { isActive: false },
    }),
    prisma.judgmentSummary.update({
      where: { id: target.id },
      data: { isActive: true },
    }),
    prisma.document.update({
      where: { id: documentId },
      data: {
        summary: asJsonValue(target.summary),
        keyIssues,
        decision,
      },
    }),
  ]);

  const totalCount = await prisma.judgmentSummary.count({ where: { documentId, ownerId: userId } });
  return hydrateCachedSummary(userId, documentId, target.summary, target.citations, {
    cached: true,
    version: target.version,
    versionCount: totalCount,
    versionId: target.id,
    provider: target.provider,
    model: target.model,
    generatedAt: target.createdAt.toISOString(),
  });
}

export async function deleteSummaryVersion(userId: string, documentId: string, versionId: string) {
  await ownedProcessedDocument(userId, documentId);
  const target = await prisma.judgmentSummary.findFirst({
    where: { id: versionId, documentId, ownerId: userId },
  });
  if (!target) throw new NotFoundError('Summary version');

  await prisma.judgmentSummary.delete({ where: { id: target.id } });

  if (target.isActive) {
    const replacement = await prisma.judgmentSummary.findFirst({
      where: { documentId, ownerId: userId },
      orderBy: { version: 'desc' },
    });
    if (replacement) {
      const raw = replacement.summary as Partial<SummaryPayload>;
      await prisma.$transaction([
        prisma.judgmentSummary.update({
          where: { id: replacement.id },
          data: { isActive: true },
        }),
        prisma.document.update({
          where: { id: documentId },
          data: {
            summary: asJsonValue(replacement.summary),
            keyIssues: (Array.isArray(raw.legalIssues) ? raw.legalIssues : []).slice(0, 20),
            decision: typeof raw.decision === 'string' ? raw.decision.slice(0, 5000) : null,
          },
        }),
      ]);
    } else {
      await prisma.document.update({
        where: { id: documentId },
        data: { summary: null as unknown as Prisma.InputJsonValue, keyIssues: [], decision: null },
      });
    }
  }

  return { deleted: true, activeUpdated: target.isActive };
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

function buildComparisonCacheKey(documentIds: string[], focus?: string | null): string {
  const sortedIds = Array.from(new Set(documentIds.map((id) => id.toLowerCase()))).sort();
  const normalizedFocus = (focus ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return crypto.createHash('sha256').update(`${sortedIds.join(',')}|${normalizedFocus}`, 'utf8').digest('hex');
}

function buildManualCacheKey(documentIds: string[]): string {
  const sortedIds = Array.from(new Set(documentIds.map((id) => id.toLowerCase()))).sort();
  const digest = crypto.createHash('sha256').update(sortedIds.join(','), 'utf8').digest('hex');
  return `manual:${digest}`;
}

function buildComparisonSourceSignature(docs: Array<{ id: string; processedAt: Date | null }>): string {
  const parts = [...docs]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((doc) => `${doc.id.toLowerCase()}:${doc.processedAt ? doc.processedAt.toISOString() : 'none'}`);
  return crypto.createHash('sha256').update(parts.join('|'), 'utf8').digest('hex');
}

function alignComparisonCasesOrder(
  rawComparison: ComparisonResult['comparison'],
  requestedIds: string[],
): ComparisonResult['comparison'] {
  if (!Array.isArray(rawComparison.cases) || rawComparison.cases.length === 0) {
    return rawComparison;
  }
  const byId = new Map(rawComparison.cases.map((entry) => [entry.documentId.toLowerCase(), entry]));
  const ordered = requestedIds
    .map((id) => byId.get(id.toLowerCase()))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  if (ordered.length !== rawComparison.cases.length) {
    return rawComparison;
  }
  return {
    ...rawComparison,
    cases: ordered,
  };
}

async function validateComparisonSelection(userId: string, documentIds: string[], maxCount = 4) {
  const uniqueIds = Array.from(new Set(documentIds));
  if (uniqueIds.length < 2) throw new ValidationError('Select at least two judgments to compare');
  if (uniqueIds.length > maxCount) {
    throw new ValidationError(`You can compare at most ${maxCount} judgments at once`);
  }
  const owned = await assertOwnedDocuments(userId, uniqueIds);
  const notReady = owned.filter(
    (d) => d.status !== 'PROCESSED' && !(d.status === 'ARCHIVED' && Boolean(d.processedAt)),
  );
  if (notReady.length > 0) {
    throw new ValidationError(`These judgments are not processed yet: ${notReady.map((d) => d.title).join(', ')}`);
  }
  return { uniqueIds, owned };
}

async function findCachedComparison(
  userId: string,
  uniqueIds: string[],
  owned: Array<{ id: string; title: string; status: string; processedAt: Date | null }>,
  cacheKey: string,
  sourceSignature: string,
) {
  const existing = await prisma.judgmentComparison.findFirst({
    where: {
      ownerId: userId,
      cacheKey,
      NOT: { provider: 'manual' },
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!existing) return null;
  if (existing.sourceSignature && existing.sourceSignature !== sourceSignature) {
    return null;
  }

  const rawComparison = existing.comparison as unknown as ComparisonResult['comparison'] | null;
  if (!rawComparison || !Array.isArray(rawComparison.cases) || rawComparison.cases.length < uniqueIds.length) {
    return null;
  }

  const alignedComparison = alignComparisonCasesOrder(rawComparison, uniqueIds);
  const titleById = new Map(owned.map((doc) => [doc.id.toLowerCase(), doc.title]));
  const alignedTitles = uniqueIds.map((id) => titleById.get(id.toLowerCase()) ?? 'Untitled judgment');

  return {
    id: existing.id,
    title: existing.title,
    focus: existing.focus,
    documentIds: uniqueIds,
    documentTitles: alignedTitles,
    availableDocumentIds: uniqueIds,
    comparison: alignedComparison,
    citations: Array.isArray(existing.citations) ? (existing.citations as unknown as VerifiedCitation[]) : [],
    insufficientEvidence: existing.insufficientEvidence,
    cached: true,
    version: existing.version ?? 1,
    provider: existing.provider ?? null,
    model: existing.model ?? null,
    generatedAt: existing.createdAt.toISOString(),
    createdAt: existing.createdAt.toISOString(),
    updatedAt: existing.updatedAt.toISOString(),
  };
}

async function loadComparisonEvidence(
  userId: string,
  uniqueIds: string[],
  owned: Array<{ id: string; title: string; status: string; processedAt: Date | null }>,
) {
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
  meta: {
    documentIds: string[];
    documentTitles: string[];
    focus?: string;
    cacheKey: string;
    sourceSignature: string;
    projectId?: string;
  },
) {
  const citedIds =
    result.citedChunkIds.length > 0
      ? result.citedChunkIds
      : inferSupportingChunkIds(JSON.stringify(result.comparison), candidates, 8);
  const verification = await verifyCitations(citedIds, candidates, userId);
  const formatted = applyComparisonCitations(result.comparison, verification.citations);
  const normalizedFocus = meta.focus?.trim() ? meta.focus.trim() : null;

  if (meta.projectId) {
    await assertProjectAccess(userId, meta.projectId, 'EDITOR');
  }

  const existingVersions = await prisma.judgmentComparison.count({
    where: { ownerId: userId, cacheKey: meta.cacheKey },
  });
  const version = Number(existingVersions ?? 0) + 1;

  const saved = await prisma.judgmentComparison.create({
    data: {
      ownerId: userId,
      projectId: meta.projectId ?? null,
      title: buildComparisonTitle(meta.documentTitles),
      focus: normalizedFocus,
      cacheKey: meta.cacheKey,
      sourceSignature: meta.sourceSignature,
      provider: result.provider,
      model: result.model,
      promptTokens: result.usage?.promptTokens ?? 0,
      completionTokens: result.usage?.completionTokens ?? 0,
      totalTokens: result.usage?.totalTokens ?? 0,
      version,
      documentIds: meta.documentIds,
      documentTitles: meta.documentTitles,
      comparison: asJsonValue(formatted.comparison),
      citations: asJsonValue(formatted.citations),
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
    cached: false,
    version: saved.version ?? version,
    provider: saved.provider ?? result.provider,
    model: saved.model ?? result.model,
    generatedAt: saved.createdAt.toISOString(),
    createdAt: saved.createdAt.toISOString(),
    updatedAt: saved.updatedAt.toISOString(),
  };
}

export async function compareDocuments(
  userId: string,
  documentIds: string[],
  focus?: string,
  refresh = false,
  projectId?: string,
) {
  if (projectId) await assertProjectAccess(userId, projectId, 'EDITOR');
  const { uniqueIds, owned } = await validateComparisonSelection(userId, documentIds);
  const cacheKey = buildComparisonCacheKey(uniqueIds, focus);
  const sourceSignature = buildComparisonSourceSignature(owned);

  if (!refresh) {
    const cached = await findCachedComparison(userId, uniqueIds, owned, cacheKey, sourceSignature);
    if (cached) {
      if (projectId && cached.id) {
        await prisma.judgmentComparison.updateMany({
          where: { id: cached.id, ownerId: userId },
          data: { projectId },
        });
      }
      return cached;
    }
  }

  const { documentIds: resolvedIds, documentTitles, documents, candidates } = await loadComparisonEvidence(
    userId,
    uniqueIds,
    owned,
  );
  const startedAt = Date.now();
  const result = await aiClient.compare(documents, focus);
  return finalizeComparison(userId, result, candidates, startedAt, {
    documentIds: resolvedIds,
    documentTitles,
    focus,
    cacheKey,
    sourceSignature,
    projectId,
  });
}

export async function streamComparison(
  userId: string,
  documentIds: string[],
  focus: string | undefined,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
  refresh = false,
  projectId?: string,
) {
  if (projectId) await assertProjectAccess(userId, projectId, 'EDITOR');
  onEvent('stage', { stage: 'sampling', message: `Checking saved comparisons for ${documentIds.length} judgments...` });
  const { uniqueIds, owned } = await validateComparisonSelection(userId, documentIds);
  const cacheKey = buildComparisonCacheKey(uniqueIds, focus);
  const sourceSignature = buildComparisonSourceSignature(owned);

  if (!refresh) {
    const cached = await findCachedComparison(userId, uniqueIds, owned, cacheKey, sourceSignature);
    if (cached) {
      if (projectId && cached.id) {
        await prisma.judgmentComparison.updateMany({
          where: { id: cached.id, ownerId: userId },
          data: { projectId },
        });
      }
      onEvent('stage', { stage: 'cached', message: 'Loaded saved comparison from database.' });
      onEvent('done', cached as unknown as Record<string, unknown>);
      return cached;
    }
  }

  onEvent('stage', { stage: 'sampling', message: `Loading passages from ${uniqueIds.length} judgments...` });
  const { documentIds: resolvedIds, documentTitles, documents, candidates } = await loadComparisonEvidence(
    userId,
    uniqueIds,
    owned,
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
    cacheKey,
    sourceSignature,
    projectId,
  });
  onEvent('done', comparison as unknown as Record<string, unknown>);
  return comparison;
}

export interface ManualComparisonOverlapItem {
  label: string;
  documentIds: string[];
  documentTitles: string[];
}

export interface ManualComparisonCase {
  documentId: string;
  title: string;
  pageCount: number;
  court: string | null;
  caseNumber: string | null;
  decisionDate: string | null;
  judges: string[];
  parties: string;
  acts: string[];
  sections: string[];
  keywords: string[];
  hasSummary: boolean;
  summaryVersion: number | null;
  summaryProvider: string | null;
  summaryModel: string | null;
  caseOverview: string;
  facts: string;
  legalIssues: string[];
  arguments: string;
  provisions: string[];
  reasoning: string;
  decision: string;
  observations: string[];
  citations: VerifiedCitation[];
  entityCount: number;
  timelineCount: number;
}

function dedupeStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

function collectSharedTerms(
  entries: Array<{ documentId: string; title: string; values: string[] }>,
): ManualComparisonOverlapItem[] {
  const buckets = new Map<
    string,
    { label: string; documentIds: string[]; documentTitles: string[] }
  >();
  for (const entry of entries) {
    for (const value of dedupeStrings(entry.values)) {
      const key = value.toLowerCase();
      const bucket = buckets.get(key) ?? { label: value, documentIds: [], documentTitles: [] };
      if (!bucket.documentIds.includes(entry.documentId)) {
        bucket.documentIds.push(entry.documentId);
        bucket.documentTitles.push(entry.title);
      }
      buckets.set(key, bucket);
    }
  }
  return Array.from(buckets.values())
    .filter((item) => item.documentIds.length >= 2)
    .sort((a, b) => b.documentIds.length - a.documentIds.length || a.label.localeCompare(b.label));
}

function formatFallbackParties(petitioners: string[], respondents: string[]): string {
  const pet = dedupeStrings(petitioners);
  const res = dedupeStrings(respondents);
  if (pet.length && res.length) return `${pet.join(', ')} v. ${res.join(', ')}`;
  if (pet.length) return `Petitioners: ${pet.join(', ')}`;
  if (res.length) return `Respondents: ${res.join(', ')}`;
  return '';
}

export async function buildManualComparison(userId: string, documentIds: string[]) {
  const { uniqueIds } = await validateComparisonSelection(userId, documentIds, 10);

  const docs = await prisma.document.findMany({
    where: { id: { in: uniqueIds }, ownerId: userId, deletedAt: null },
    select: {
      id: true,
      title: true,
      pageCount: true,
      processedAt: true,
      summary: true,
      keyIssues: true,
      decision: true,
      metadata: {
        select: {
          court: true,
          caseNumber: true,
          decisionDate: true,
          judges: true,
          petitioners: true,
          respondents: true,
          acts: true,
          sections: true,
          keywords: true,
        },
      },
      summaries: {
        where: { ownerId: userId, isActive: true },
        orderBy: { version: 'desc' },
        take: 1,
        select: {
          version: true,
          provider: true,
          model: true,
          summary: true,
          citations: true,
        },
      },
      _count: { select: { legalEntities: true, timelineEvents: true } },
    },
  });

  const docById = new Map(docs.map((doc) => [doc.id, doc]));
  const cases: ManualComparisonCase[] = uniqueIds
    .map((id) => docById.get(id))
    .filter((doc): doc is NonNullable<typeof doc> => Boolean(doc))
    .map((doc) => {
      const activeRow = doc.summaries[0] ?? null;
      const rawSummary = activeRow?.summary ?? doc.summary;
      const hasSummary = hasValidCachedSummary(rawSummary);
      const parsedSummary = hasSummary
        ? (normalizeStoredSummary(rawSummary) as Partial<SummaryPayload> & { citations?: VerifiedCitation[] })
        : null;
      const meta = doc.metadata;
      const provisions = dedupeStrings([
        ...(Array.isArray(parsedSummary?.provisions) ? parsedSummary.provisions : []),
        ...(meta?.acts ?? []),
        ...(meta?.sections ?? []),
      ]);
      const legalIssues = dedupeStrings(
        Array.isArray(parsedSummary?.legalIssues) && parsedSummary.legalIssues.length > 0
          ? parsedSummary.legalIssues
          : doc.keyIssues,
      );
      const citations = Array.isArray(activeRow?.citations)
        ? (activeRow.citations as unknown as VerifiedCitation[])
        : Array.isArray(parsedSummary?.citations)
          ? parsedSummary.citations
          : [];

      return {
        documentId: doc.id,
        title: doc.title,
        pageCount: doc.pageCount,
        court: meta?.court ?? null,
        caseNumber: meta?.caseNumber ?? null,
        decisionDate: meta?.decisionDate ? meta.decisionDate.toISOString() : null,
        judges: dedupeStrings(meta?.judges ?? []),
        parties:
          (typeof parsedSummary?.parties === 'string' && parsedSummary.parties.trim()) ||
          formatFallbackParties(meta?.petitioners ?? [], meta?.respondents ?? []),
        acts: dedupeStrings(meta?.acts ?? []),
        sections: dedupeStrings(meta?.sections ?? []),
        keywords: dedupeStrings(meta?.keywords ?? []),
        hasSummary,
        summaryVersion: activeRow?.version ?? (hasSummary ? 1 : null),
        summaryProvider: activeRow?.provider ?? null,
        summaryModel: activeRow?.model ?? null,
        caseOverview: typeof parsedSummary?.caseOverview === 'string' ? parsedSummary.caseOverview.trim() : '',
        facts: typeof parsedSummary?.facts === 'string' ? parsedSummary.facts.trim() : '',
        legalIssues,
        arguments: typeof parsedSummary?.arguments === 'string' ? parsedSummary.arguments.trim() : '',
        provisions,
        reasoning: typeof parsedSummary?.reasoning === 'string' ? parsedSummary.reasoning.trim() : '',
        decision:
          (typeof parsedSummary?.decision === 'string' && parsedSummary.decision.trim()) ||
          doc.decision?.trim() ||
          '',
        observations: dedupeStrings(Array.isArray(parsedSummary?.observations) ? parsedSummary.observations : []),
        citations,
        entityCount: doc._count?.legalEntities ?? 0,
        timelineCount: doc._count?.timelineEvents ?? 0,
      };
    });

  const sharedProvisions = collectSharedTerms(
    cases.map((item) => ({ documentId: item.documentId, title: item.title, values: item.provisions })),
  );
  const sharedJudges = collectSharedTerms(
    cases.map((item) => ({ documentId: item.documentId, title: item.title, values: item.judges })),
  );
  const sharedKeywords = collectSharedTerms(
    cases.map((item) => ({
      documentId: item.documentId,
      title: item.title,
      values: [...item.keywords, ...item.legalIssues],
    })),
  );

  let savedAiComparisonId: string | null = null;
  if (uniqueIds.length <= 4 && prisma.judgmentComparison?.findFirst) {
    const existingAi = await prisma.judgmentComparison.findFirst({
      where: {
        ownerId: userId,
        cacheKey: buildComparisonCacheKey(uniqueIds, undefined),
        NOT: { provider: 'manual' },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    savedAiComparisonId = existingAi?.id ?? null;
  }

  return {
    mode: 'manual' as const,
    documentIds: cases.map((item) => item.documentId),
    documentTitles: cases.map((item) => item.title),
    missingSummaryDocumentIds: cases.filter((item) => !item.hasSummary).map((item) => item.documentId),
    savedAiComparisonId,
    cases,
    overlaps: {
      sharedProvisions,
      sharedJudges,
      sharedKeywords,
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function saveManualComparisonSnapshot(userId: string, documentIds: string[], projectId?: string) {
  if (projectId) await assertProjectAccess(userId, projectId, 'EDITOR');
  const matrix = await buildManualComparison(userId, documentIds);
  const similarities = [
    ...matrix.overlaps.sharedProvisions.map(
      (item) => `Shared statute/provision: ${item.label} (${item.documentTitles.join(', ')})`,
    ),
    ...matrix.overlaps.sharedJudges.map(
      (item) => `Common judge: ${item.label} (${item.documentTitles.join(', ')})`,
    ),
    ...matrix.overlaps.sharedKeywords.map(
      (item) => `Common issue/topic: ${item.label} (${item.documentTitles.join(', ')})`,
    ),
  ];
  const differences = matrix.cases.map((item) => {
    const courtPart = item.court ?? 'Court not recorded';
    const decisionPart = item.decision ? item.decision.slice(0, 180) : 'Outcome not recorded';
    return `${item.title}: ${courtPart} — ${decisionPart}`;
  });
  const comparison: ComparisonResult['comparison'] = {
    cases: matrix.cases.map((item) => ({
      documentId: item.documentId,
      title: item.title,
      facts: item.facts || item.caseOverview || 'Not generated yet.',
      legalIssues: item.legalIssues,
      arguments: item.arguments || 'Not generated yet.',
      reasoning: item.reasoning || 'Not generated yet.',
      provisions: item.provisions,
      decision: item.decision || 'Not recorded.',
    })),
    similarities,
    differences,
    conflicts: [],
    conclusion:
      matrix.missingSummaryDocumentIds.length > 0
        ? `Manual side-by-side matrix compiled from stored database records (${matrix.cases.length - matrix.missingSummaryDocumentIds.length} of ${matrix.cases.length} summaries stored; 0 AI tokens used).`
        : `Manual side-by-side matrix compiled from ${matrix.cases.length} stored judgment summaries and metadata (0 AI tokens used).`,
  };
  const cited = matrix.cases.flatMap((item) => item.citations).slice(0, 16);
  const cacheKey = buildManualCacheKey(matrix.documentIds);
  const existingVersions = await prisma.judgmentComparison.count({
    where: { ownerId: userId, cacheKey },
  });
  const version = Number(existingVersions ?? 0) + 1;

  const saved = await prisma.judgmentComparison.create({
    data: {
      ownerId: userId,
      projectId: projectId ?? null,
      title: buildComparisonTitle(matrix.documentTitles),
      focus: 'Manual side-by-side',
      cacheKey,
      sourceSignature: null,
      provider: 'manual',
      model: 'database-matrix',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      version,
      documentIds: matrix.documentIds,
      documentTitles: matrix.documentTitles,
      comparison: asJsonValue(comparison),
      citations: asJsonValue(cited),
      insufficientEvidence: false,
    },
  });

  return {
    id: saved.id,
    title: saved.title,
    focus: saved.focus,
    documentIds: saved.documentIds,
    documentTitles: saved.documentTitles,
    availableDocumentIds: saved.documentIds,
    comparison,
    citations: cited,
    insufficientEvidence: false,
    cached: true,
    version: saved.version ?? version,
    provider: 'manual',
    model: 'database-matrix',
    generatedAt: saved.createdAt.toISOString(),
    createdAt: saved.createdAt.toISOString(),
    updatedAt: saved.updatedAt.toISOString(),
  };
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
        provider: true,
        model: true,
        version: true,
        totalTokens: true,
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
      version: row.version ?? 1,
      provider: row.provider ?? null,
      model: row.model ?? null,
      totalTokens: row.totalTokens ?? 0,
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
    cached: true,
    version: row.version ?? 1,
    provider: row.provider ?? null,
    model: row.model ?? null,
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
    where: { ownerId: userId, scope: 'LIBRARY', deletedAt: null, id: { not: documentId } },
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
