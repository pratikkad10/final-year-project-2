import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryRaw = vi.fn();
const embed = vi.fn();
const docFindFirst = vi.fn();
const metaFindUnique = vi.fn();
const chunkFindMany = vi.fn();

vi.mock('../../config/prisma', () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => queryRaw(...args),
    document: { findFirst: (...args: unknown[]) => docFindFirst(...args), findMany: vi.fn() },
    documentMetadata: { findUnique: (...args: unknown[]) => metaFindUnique(...args) },
    documentChunk: { findMany: (...args: unknown[]) => chunkFindMany(...args) },
  },
}));

vi.mock('../aiClient.service', () => ({
  aiClient: {
    embed: (...args: unknown[]) => embed(...args),
  },
}));

vi.mock('../../config/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import {
  extractDistinctiveTerms,
  filterSemanticMatches,
  hybridRetrieve,
  interleaveByDocument,
  isScopedOverviewQuestion,
  needsBroadScopedCoverage,
  retrieveBalancedScopedChunks,
  sampleDocumentEvidence,
} from '../retrieval.service';

describe('extractDistinctiveTerms', () => {
  it('strips question stopwords while preserving distinctive legal words and statutory numbers', () => {
    const terms = extractDistinctiveTerms(
      'What did the court hold about the limitation period for cheque dishonour complaints under 138?',
    );

    expect(terms).toEqual(['limitation', 'period', 'cheque', 'dishonour', 'complaints', '138']);
    expect(terms).not.toContain('what');
    expect(terms).not.toContain('the');
    expect(terms).not.toContain('court');
    expect(terms).not.toContain('hold');
  });

  it('falls back to content words when a query uses only generic terms', () => {
    expect(extractDistinctiveTerms('court order')).toEqual(['court', 'order']);
  });
});

describe('filterSemanticMatches', () => {
  it('drops unrelated background matches below the relative semantic floor', () => {
    const rows = [
      { id: 'c1', score: 0.5264 },
      { id: 'c2', score: 0.5043 },
      { id: 'c3', score: 0.4386 },
      { id: 'noise-1', score: 0.3412 },
      { id: 'noise-2', score: 0.2823 },
    ];

    const kept = filterSemanticMatches(rows);
    expect(kept.map((r) => r.id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('keeps conceptual synonym hits when unrelated judgments sit lower', () => {
    const rows = [
      { id: 'priya-2', score: 0.4064 },
      { id: 'priya-3', score: 0.3408 },
      { id: 'other-1', score: 0.2239 },
      { id: 'other-2', score: 0.1742 },
    ];

    const kept = filterSemanticMatches(rows);
    expect(kept.map((r) => r.id)).toEqual(['priya-2', 'priya-3']);
  });

  it('returns empty when every candidate is below the minimum cosine relevance floor', () => {
    const rows = [
      { id: 'noise-1', score: 0.16 },
      { id: 'noise-2', score: 0.09 },
    ];

    expect(filterSemanticMatches(rows)).toEqual([]);
  });
});

describe('hybridRetrieve semantic filtering', () => {
  beforeEach(() => {
    queryRaw.mockReset();
    embed.mockReset();
  });

  it('prioritizes semantic meaning matches and rejects single-word off-topic keyword hits in hybrid mode', async () => {
    embed.mockResolvedValue({
      vectors: [[0.1, 0.2]],
      dimensions: 2,
      model: 'nvidia/nemotron-3.5-embed-8b:free',
    });

    const row = (id: string, score: number, text: string) => ({
      id,
      documentId: 'doc-1',
      pageNumber: 3,
      paragraphIndex: 1,
      chunkIndex: 0,
      text,
      documentTitle: 'Priya Nair v. Union Trading',
      court: 'Kerala High Court',
      caseNumber: 'CrlA 245/2023',
      decisionDate: null,
      score,
    });

    // Dense query returns 1 strong match + 1 noisy low-score chunk; keyword returns 1 stray single-word hit.
    queryRaw
      .mockResolvedValueOnce([
        row('relevant-1', 0.52, 'Section 142 proviso allows condoning delay for cheque dishonour complaints.'),
        row('weak-noise', 0.21, 'Land partition decree discussion.'),
      ])
      .mockResolvedValueOnce([
        row('relevant-1', 0.9, 'Section 142 proviso allows condoning delay for cheque dishonour complaints.'),
        row('single-word-noise', 0.2, 'The period of cultivation spanned five years.'),
      ])
      .mockResolvedValueOnce([]);

    const result = await hybridRetrieve({
      userId: '11111111-1111-4111-8111-111111111111',
      query: 'limitation period for cheque dishonour complaints',
      mode: 'hybrid',
      limit: 10,
    });

    expect(result.chunks.map((c) => c.id)).toEqual(['relevant-1']);
    expect(result.denseUsed).toBe(true);
    const sqlStrings = (queryRaw.mock.calls[0]?.[0] as { strings?: readonly string[] } | undefined)?.strings?.join(' ') ?? '';
    expect(sqlStrings).toContain("'LIBRARY'");
  });

  it('returns empty for unrelated queries when semantic matching finds nothing and keyword overlap is low', async () => {
    embed.mockResolvedValue({
      vectors: [[0.1, 0.2]],
      dimensions: 2,
      model: 'nvidia/nemotron-3.5-embed-8b:free',
    });

    const unrelated = {
      id: 'tax-only',
      documentId: 'doc-2',
      pageNumber: 5,
      paragraphIndex: 1,
      chunkIndex: 0,
      text: 'The assessee disputed municipal land tax assessment.',
      documentTitle: 'Land Suit',
      court: null,
      caseNumber: null,
      decisionDate: null,
      score: 0.14,
    };

    queryRaw
      .mockResolvedValueOnce([unrelated])
      .mockResolvedValueOnce([{ ...unrelated, score: 0.4 }])
      .mockResolvedValueOnce([]);

    const result = await hybridRetrieve({
      userId: '11111111-1111-4111-8111-111111111111',
      query: 'quantum computing algorithms and tax depreciation on solar panels',
      mode: 'hybrid',
      limit: 10,
    });

    expect(result.chunks).toEqual([]);
    expect(result.denseUsed).toBe(false);
  });

  it('never backfills random passages for unrelated questions like "what is apple?" even when scoped', async () => {
    embed.mockResolvedValue({
      vectors: [[0.1, 0.2]],
      dimensions: 2,
      model: 'nvidia/nemotron-3.5-embed-8b:free',
    });

    queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'stray-hit',
          documentId: 'doc-1',
          pageNumber: 2,
          paragraphIndex: 1,
          chunkIndex: 0,
          text: 'The appellant sold apples in the market dispute.',
          documentTitle: 'Market Suit',
          court: null,
          caseNumber: null,
          decisionDate: null,
          score: 0.1,
        },
      ])
      .mockResolvedValueOnce([]);

    const result = await hybridRetrieve({
      userId: '11111111-1111-4111-8111-111111111111',
      query: 'what is apple?',
      documentIds: ['22222222-2222-4222-8222-222222222222'],
      mode: 'hybrid',
      limit: 10,
      allowBroadDocumentSampling: false,
    });

    expect(result.chunks).toEqual([]);
    expect(queryRaw).toHaveBeenCalledTimes(3);
  });
});

describe('isScopedOverviewQuestion', () => {
  it('detects summary/overview intents while rejecting off-topic or specific questions', () => {
    expect(isScopedOverviewQuestion('Summarize this judgment')).toBe(true);
    expect(isScopedOverviewQuestion('What is this case about?')).toBe(true);
    expect(isScopedOverviewQuestion('what is apple?')).toBe(false);
    expect(isScopedOverviewQuestion('What did the court hold on limitation?')).toBe(false);
  });
});

describe('needsBroadScopedCoverage & multi-document retrieval', () => {
  beforeEach(() => {
    queryRaw.mockReset();
    embed.mockReset();
    docFindFirst.mockReset();
    metaFindUnique.mockReset();
    chunkFindMany.mockReset();
  });

  it('recognizes multi-case comparison and similarity queries while keeping off-topic queries strict', () => {
    expect(needsBroadScopedCoverage('compare both selected cases results find similarity')).toBe(true);
    expect(needsBroadScopedCoverage('what are the differences between these two judgments?')).toBe(true);
    expect(needsBroadScopedCoverage('what is apple?')).toBe(false);
  });

  it('interleaves chunks round-robin across documents', () => {
    const items = [
      { id: 'a1', documentId: 'doc-1' },
      { id: 'a2', documentId: 'doc-1' },
      { id: 'a3', documentId: 'doc-1' },
      { id: 'b1', documentId: 'doc-2' },
      { id: 'b2', documentId: 'doc-2' },
    ];
    expect(interleaveByDocument(items, 4, ['doc-1', 'doc-2']).map((i) => i.id)).toEqual([
      'a1',
      'b1',
      'a2',
      'b2',
    ]);
  });

  it('retrieves balanced chunks from both selected cases for comparison queries', async () => {
    embed.mockResolvedValue({
      vectors: [[0.1, 0.2]],
      dimensions: 2,
      model: 'nvidia/nemotron-3.5-embed-8b:free',
    });
    queryRaw.mockResolvedValue([]);

    docFindFirst
      .mockResolvedValueOnce({ id: 'doc-1', title: 'Aarav Mehta v. State of Maharashtra' })
      .mockResolvedValueOnce({ id: 'doc-2', title: 'Priya Nair v. Union Trading' });
    metaFindUnique.mockResolvedValue(null);
    chunkFindMany
      .mockResolvedValueOnce([
        { id: 'a1', documentId: 'doc-1', pageNumber: 1, paragraphIndex: 1, chunkIndex: 0, text: 'Case 1 facts' },
        { id: 'a2', documentId: 'doc-1', pageNumber: 3, paragraphIndex: 2, chunkIndex: 1, text: 'Case 1 decision' },
      ])
      .mockResolvedValueOnce([
        { id: 'b1', documentId: 'doc-2', pageNumber: 1, paragraphIndex: 1, chunkIndex: 0, text: 'Case 2 facts' },
        { id: 'b2', documentId: 'doc-2', pageNumber: 3, paragraphIndex: 2, chunkIndex: 1, text: 'Case 2 decision' },
      ]);

    const result = await retrieveBalancedScopedChunks({
      userId: '11111111-1111-4111-8111-111111111111',
      query: 'compare both selected cases results find similarity',
      documentIds: ['doc-1', 'doc-2'],
      limit: 6,
    });

    expect(result.chunks.map((c) => c.id)).toEqual(['a1', 'b1', 'a2', 'b2']);
  });
});

describe('sampleDocumentEvidence', () => {
  it('spans from the opening caption to the closing signature chunk when subsampling', async () => {
    docFindFirst.mockResolvedValue({ id: 'doc-1', title: 'Test Suit' });
    metaFindUnique.mockResolvedValue(null);
    const total = Array.from({ length: 102 }, (_, index) => ({
      id: `chunk-${index}`,
      documentId: 'doc-1',
      pageNumber: Math.floor(index / 4) + 1,
      paragraphIndex: index + 1,
      chunkIndex: index,
      text: `Passage ${index}`,
    }));
    chunkFindMany.mockResolvedValue(total);

    const sampled = await sampleDocumentEvidence('user-1', 'doc-1', 40);
    expect(sampled).toHaveLength(40);
    expect(sampled[0]?.chunkIndex).toBe(0);
    expect(sampled[sampled.length - 1]?.chunkIndex).toBe(101);
  });
});
