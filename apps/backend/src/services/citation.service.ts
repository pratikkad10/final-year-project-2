import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import type { SummaryPayload } from './ai.types';
export interface CitationCandidate {
  id: string;
}

export interface VerifiedCitation {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  caseName: string | null;
  court: string | null;
  caseNumber: string | null;
  decisionDate: string | null;
  pageNumber: number;
  paragraphNumber: number | null;
  excerpt: string;
  verified: true;
  rank: number;
}

export interface CitationVerificationResult {
  citations: VerifiedCitation[];
  rejectedIds: string[];
  unknownIds: string[];
}

/**
 * Independently verifies every chunk ID the model claims to cite.
 *
 * Rules enforced here:
 *  - the chunk must exist in the database,
 *  - the chunk must belong to a document owned by the requesting user,
 *  - the chunk must have been part of the retrieval candidate set for this query,
 *  - page and paragraph numbers come from the database, never from the model.
 */
export async function verifyCitations(
  citedChunkIds: string[],
  candidates: CitationCandidate[],
  userId: string,
): Promise<CitationVerificationResult> {
  const unique = Array.from(new Set(citedChunkIds.filter((id) => typeof id === 'string' && id.length > 0)));
  const candidateIds = new Set(candidates.map((c) => c.id));
  const notRetrieved = unique.filter((id) => !candidateIds.has(id));

  const lookupIds = unique.filter((id) => candidateIds.has(id));
  if (lookupIds.length === 0) {
    return { citations: [], rejectedIds: notRetrieved, unknownIds: [] };
  }

  const citations = await fetchVerifiedChunks(lookupIds, unique, userId);

  const verifiedIds = new Set(citations.map((c) => c.chunkId));
  const unknownIds = lookupIds.filter((id) => !verifiedIds.has(id));

  return {
    citations,
    rejectedIds: [...notRetrieved, ...unknownIds],
    unknownIds,
  };
}

/**
 * Fetches and orders owned, non-deleted document chunks by verified database metadata.
 */
async function fetchVerifiedChunks(
  lookupIds: string[],
  orderedIds: string[],
  userId: string,
): Promise<VerifiedCitation[]> {
  if (lookupIds.length === 0) return [];

  const records = await prisma.documentChunk.findMany({
    where: {
      id: { in: lookupIds },
      document: { ownerId: userId, deletedAt: null },
    },
    include: {
      document: {
        select: {
          id: true,
          title: true,
          caseRef: { select: { title: true, courtName: true, caseNumber: true, decisionDate: true } },
          metadata: { select: { court: true, caseNumber: true, decisionDate: true } },
        },
      },
    },
  });

  const byId = new Map(records.map((r) => [r.id.toLowerCase(), r]));
  const citations: VerifiedCitation[] = [];

  for (const rawId of orderedIds) {
    const record = byId.get(rawId.toLowerCase());
    if (!record) continue;
    citations.push({
      chunkId: record.id,
      documentId: record.document.id,
      documentTitle: record.document.title,
      caseName: record.document.caseRef?.title ?? null,
      court: record.document.metadata?.court ?? record.document.caseRef?.courtName ?? null,
      caseNumber: record.document.metadata?.caseNumber ?? record.document.caseRef?.caseNumber ?? null,
      decisionDate:
        (record.document.metadata?.decisionDate ?? record.document.caseRef?.decisionDate)?.toISOString() ?? null,
      pageNumber: record.pageNumber,
      paragraphNumber: record.paragraphIndex,
      excerpt: record.text.slice(0, 700),
      verified: true,
      rank: citations.length + 1,
    });
  }

  return citations;
}

/** Verifies chunk UUIDs recovered from stored messages against owned chunks in PostgreSQL. */
export async function verifyStoredChunkIds(chunkIds: string[], userId: string): Promise<VerifiedCitation[]> {
  const unique = Array.from(new Set(chunkIds.filter((id) => typeof id === 'string' && id.length > 0)));
  return fetchVerifiedChunks(unique, unique, userId);
}

const MARKER_PATTERN =
  /(?:\[\[(?:(?:chunk|cite)\s*:\s*)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*\]\]|\[(?:(?:chunk|cite)\s*:\s*)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*\])/gi;
const UUID_PATTERN = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;

export interface CitationMapper {
  replace(text: string): string;
  orderedCitations(): VerifiedCitation[];
}

/**
 * Stateful citation mapper that numbers verified chunk references consistently
 * across one or more text fields and strips unverifiable markers.
 */
export function createCitationMapper(citations: VerifiedCitation[]): CitationMapper {
  const byLowerId = new Map(citations.map((c) => [c.chunkId.toLowerCase(), c]));
  const order: string[] = [];
  const numbered = new Map<string, number>();

  const numberFor = (rawId: string): number | null => {
    const citation = byLowerId.get(rawId.toLowerCase());
    if (!citation) return null;
    let number = numbered.get(citation.chunkId);
    if (!number) {
      order.push(citation.chunkId);
      number = order.length;
      numbered.set(citation.chunkId, number);
    }
    return number;
  };

  return {
    replace(text: string): string {
      let content = text.replace(MARKER_PATTERN, (_match, g1?: string, g2?: string) => {
        const id = g1 || g2 || '';
        const number = numberFor(id);
        return number ? `[${number}]` : '';
      });

      // Some models emit bare IDs instead of markers; only rewrite IDs that were verified.
      for (const citation of citations) {
        const bare = new RegExp(`(^|[^\\w])${citation.chunkId}($|[^\\w])`, 'gi');
        content = content.replace(bare, (_match, before: string, after: string) => {
          const number = numberFor(citation.chunkId);
          return number ? `${before}[${number}]${after}` : `${before}${after}`;
        });
      }

      // Any marker left over was not verifiable; strip it, including malformed
      // identifiers that do not look like a UUID.
      return content
        .replace(/\[\[(?:(?:chunk|cite)\s*:)?[^\]]*\]\]/gi, '')
        .replace(/\[(?:chunk|cite)\s*:[^\]]*\]/gi, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    },

    orderedCitations(): VerifiedCitation[] {
      return order
        .map((id) => citations.find((c) => c.chunkId === id))
        .filter((c): c is VerifiedCitation => Boolean(c))
        .map((c, index) => ({ ...c, rank: index + 1 }));
    },
  };
}

const PAGE_REF_PATTERN = /\bpages?\s+(\d{1,4})\b|\bp\.?\s*(\d{1,4})\b/gi;
const TOKEN_PATTERN = /[a-z0-9]{3,}/gi;
const ATTRIBUTION_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'were', 'been', 'have',
  'has', 'had', 'was', 'are', 'not', 'but', 'his', 'her', 'their', 'which',
  'there', 'what', 'when', 'where', 'who', 'how', 'will', 'would', 'could',
  'should', 'into', 'onto', 'upon', 'under', 'over', 'between', 'against',
  'about', 'page', 'pages', 'direct', 'answer', 'key', 'reasoning', 'details',
  'sources', 'judgment', 'judgments', 'court', 'case', 'plaintiff', 'defendant',
  'appellant', 'respondent', 'petitioner', 'order', 'section', 'sections',
  'act', 'held', 'noted', 'stated', 'observed', 'established', 'available',
  'passages', 'provided', 'facts', 'arguments', 'decision', 'overview',
  'parties', 'provisions', 'issues', 'observations',
]);

function contentTokens(text: string): Set<string> {
  const matches = text.toLowerCase().match(TOKEN_PATTERN) ?? [];
  return new Set(matches.filter((token) => !ATTRIBUTION_STOPWORDS.has(token)));
}

/** Extracts unique chunk UUIDs present in inline markers or plain text. */
export function extractUuidCandidates(text: string): string[] {
  const seen = new Set<string>();
  const matches = text.match(UUID_PATTERN) ?? [];
  for (const m of matches) seen.add(m.toLowerCase());
  return Array.from(seen);
}

/**
 * Matches retrieved candidates against generated prose using cited page numbers
 * and distinctive lexical overlap when explicit citation markers are missing.
 */
export function inferSupportingChunkIds(
  text: string,
  candidates: Array<{ id: string; text?: string; pageNumber?: number }>,
  maxCitations = 5,
): string[] {
  if (!text || candidates.length === 0) return [];

  const answerTokens = contentTokens(text);
  const mentionedPages = new Set<number>();
  for (const match of text.matchAll(PAGE_REF_PATTERN)) {
    const raw = match[1] ?? match[2];
    if (raw) mentionedPages.add(Number(raw));
  }
  if (answerTokens.size === 0 && mentionedPages.size === 0) return [];

  const minOverlap = answerTokens.size <= 6 ? 1 : 2;
  const scored: Array<{ id: string; score: number }> = [];

  candidates.forEach((candidate, index) => {
    if (!candidate.id) return;
    const chunkTokens = contentTokens(candidate.text ?? '');
    let overlap = 0;
    for (const token of answerTokens) {
      if (chunkTokens.has(token)) overlap += 1;
    }
    const pageHit = typeof candidate.pageNumber === 'number' && mentionedPages.has(candidate.pageNumber);
    if (overlap < minOverlap && !(pageHit && (overlap >= 1 || answerTokens.size === 0))) {
      return;
    }
    const score = overlap + (pageHit ? 4 : 0) + Math.max(0, (candidates.length - index) * 0.01);
    scored.push({ id: candidate.id, score });
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxCitations)
    .map((item) => item.id);
}

/**
 * Replaces model citation markers with verified numeric references.
 * Unknown or unretrieved references are removed from the answer instead of
 * being rendered as if they were real.
 */
export function applyVerifiedCitations(
  answer: string,
  citations: VerifiedCitation[],
): { content: string; citations: VerifiedCitation[] } {
  const mapper = createCitationMapper(citations);
  const content = mapper.replace(answer);
  const inlineCitations = mapper.orderedCitations();
  const effectiveCitations =
    inlineCitations.length > 0
      ? inlineCitations
      : citations.map((c, index) => ({ ...c, rank: index + 1 }));
  return { content, citations: effectiveCitations };
}

/**
 * Cleans residual unverified UUIDs, empty brackets, and spacing artifacts so
 * responses displayed to readers never contain internal identifiers.
 */
export function sanitizeReadableResponse(text: string): string {
  const cleaned = text
    .replace(/\[\[(?:(?:chunk|cite)\s*:)?[^\]]*\]\]/gi, '')
    .replace(/\[(?:chunk|cite)\s*:[^\]]*\]/gi, '')
    .replace(/\b(?:chunk|passage|source|document)\s*id\s*[:=-]?\s*/gi, '')
    .replace(UUID_PATTERN, '')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/(\d)[ \t]*[\u2013\u2014][ \t]*(\d)/g, '$1-$2')
    .replace(/^([ \t]*[-*\u2022\u00b7])[ \t]*[\u2013\u2014-][ \t]+/gm, '$1 ')
    .replace(/^[ \t]*[-*\u2022\u00b7][ \t]*[\u2013\u2014-]?[ \t]*$/gm, '')
    .replace(/^[ \t]*[\u2022\u00b7\u25e6\u25aa\u2023\u2014\u2013][ \t]+/gm, '- ')
    .replace(/[ \t]*[\u2022\u00b7\u25e6\u25aa\u2023][ \t]*/g, ', ')
    .replace(/([,;:.!?])[ \t]*(?:\u2014|\u2013|--)[ \t]*/g, '$1 ')
    .replace(/(?:[ \t]*\u2014[ \t]*|[ \t]+(?:\u2013|--)[ \t]+)/g, ', ')
    .replace(/\u2013/g, '-')
    .replace(/[ \t]*\u2026[ \t]*(?=$|\n)/g, '.')
    .replace(/\u2026/g, '...')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/,{2,}/g, ',')
    .replace(/([.;:!?]),/g, '$1')
    .replace(/^[ \t]*[,;][ \t]+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Drop an empty trailing Sources heading if all lines under it were removed.
  return cleaned.replace(/\n+##\s*Sources\s*$/i, '').trim();
}

/**
 * Formats summary fields using verified citations and removes any stray chunk markers or UUIDs.
 */
export function applySummaryCitations<T extends Partial<SummaryPayload>>(
  rawSummary: T,
  rawCitations: VerifiedCitation[],
) {
  const mapper = createCitationMapper(rawCitations);
  const cleanText = (v: unknown) => (typeof v === 'string' ? sanitizeReadableResponse(mapper.replace(v)) : undefined);
  const cleanList = (v: unknown) =>
    Array.isArray(v)
      ? v.map((item) => (typeof item === 'string' ? sanitizeReadableResponse(mapper.replace(item)) : '')).filter(Boolean)
      : undefined;

  const summary = {
    ...rawSummary,
    ...(rawSummary.caseOverview !== undefined ? { caseOverview: cleanText(rawSummary.caseOverview) } : {}),
    ...(rawSummary.parties !== undefined ? { parties: cleanText(rawSummary.parties) } : {}),
    ...(rawSummary.facts !== undefined ? { facts: cleanText(rawSummary.facts) } : {}),
    ...(rawSummary.arguments !== undefined ? { arguments: cleanText(rawSummary.arguments) } : {}),
    ...(rawSummary.reasoning !== undefined ? { reasoning: cleanText(rawSummary.reasoning) } : {}),
    ...(rawSummary.decision !== undefined ? { decision: cleanText(rawSummary.decision) } : {}),
    ...(rawSummary.legalIssues !== undefined ? { legalIssues: cleanList(rawSummary.legalIssues) } : {}),
    ...(rawSummary.provisions !== undefined ? { provisions: cleanList(rawSummary.provisions) } : {}),
    ...(rawSummary.observations !== undefined ? { observations: cleanList(rawSummary.observations) } : {}),
  };
  const ordered = mapper.orderedCitations();
  return {
    summary,
    citations: ordered.length > 0 ? ordered : rawCitations,
  };
}

/**
 * Normalizes a persisted summary JSON blob for safe UI display without raw markers or false flags.
 */
export function normalizeStoredSummary(rawSummary: unknown): unknown {
  if (!rawSummary || typeof rawSummary !== 'object') return rawSummary;
  const cached = rawSummary as Partial<SummaryPayload> & {
    citations?: VerifiedCitation[];
    insufficientEvidence?: boolean;
    provider?: unknown;
    model?: unknown;
  };
  const cachedCitations = Array.isArray(cached.citations) ? cached.citations : [];
  const normalized = applySummaryCitations(cached, cachedCitations);
  const { provider: _provider, model: _model, ...cleanSummary } = normalized.summary as Record<string, unknown>;
  return {
    ...cleanSummary,
    citations: normalized.citations,
    insufficientEvidence: false,
  };
}

export async function persistMessageCitations(
  messageId: string,
  citations: VerifiedCitation[],
): Promise<void> {
  if (citations.length === 0) return;
  try {
    await prisma.messageCitation.createMany({
      data: citations.map((c) => ({
        messageId,
        chunkId: c.chunkId,
        documentId: c.documentId,
        pageNumber: c.pageNumber,
        paragraphNumber: c.paragraphNumber,
        excerpt: c.excerpt.slice(0, 2000),
        verified: true,
        rank: c.rank,
      })),
    });
  } catch (err) {
    logger.warn({ err, messageId }, 'Failed to persist message citations');
  }
}
