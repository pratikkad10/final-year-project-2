import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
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

  const byId = new Map(records.map((r) => [r.id, r]));
  const citations: VerifiedCitation[] = [];

  for (const chunkId of unique) {
    const record = byId.get(chunkId);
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

  const verifiedIds = new Set(citations.map((c) => c.chunkId));
  const unknownIds = lookupIds.filter((id) => !verifiedIds.has(id));

  return {
    citations,
    rejectedIds: [...notRetrieved, ...unknownIds],
    unknownIds,
  };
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
  const byId = new Map(citations.map((c) => [c.chunkId, c]));
  const order: string[] = [];
  const numbered = new Map<string, number>();

  const markerPattern = /\[\[(?:chunk|cite):\s*([0-9a-fA-F-]{36})\s*\]\]/g;

  let content = answer.replace(markerPattern, (_match, id: string) => {
    const key = id.toLowerCase();
    if (!byId.has(key) && !citations.some((c) => c.chunkId.toLowerCase() === key)) return '';
    const citation = byId.get(key) ?? citations.find((c) => c.chunkId.toLowerCase() === key);
    if (!citation) return '';
    let number = numbered.get(citation.chunkId);
    if (!number) {
      order.push(citation.chunkId);
      number = order.length;
      numbered.set(citation.chunkId, number);
    }
    return `[${number}]`;
  });

  // Some models emit bare IDs instead of markers; only rewrite IDs that were verified.
  for (const citation of citations) {
    const bare = new RegExp(`(^|[^\\w])${citation.chunkId}($|[^\\w])`, 'g');
    content = content.replace(bare, (match, before: string, after: string) => {
      let number = numbered.get(citation.chunkId);
      if (!number) {
        order.push(citation.chunkId);
        number = order.length;
        numbered.set(citation.chunkId, number);
      }
      return `${before}[${number}]${after}`;
    });
  }

  // Any marker left over was not verifiable; strip it, including malformed
  // identifiers that do not look like a UUID.
  content = content.replace(/\[\[(?:chunk|cite):\s*[^\]]*\]\]/g, '').replace(/\n{3,}/g, '\n\n').trim();

  const ordered = order
    .map((id) => citations.find((c) => c.chunkId === id))
    .filter((c): c is VerifiedCitation => Boolean(c))
    .map((c, index) => ({ ...c, rank: index + 1 }));

  return { content, citations: ordered };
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
