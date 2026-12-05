import { beforeEach, describe, expect, it, vi } from 'vitest';

const judgmentComparisonCreate = vi.fn();
const judgmentComparisonFindMany = vi.fn();
const judgmentComparisonCount = vi.fn();
const judgmentComparisonFindFirst = vi.fn();
const judgmentComparisonDeleteMany = vi.fn();
const documentFindMany = vi.fn();
const documentFindFirst = vi.fn();
const legalTimelineFindMany = vi.fn();
const legalTimelineDeleteMany = vi.fn();
const legalTimelineCreateMany = vi.fn();
const aiUsageFindFirst = vi.fn();
const prismaTransaction = vi.fn();

const assertOwnedDocuments = vi.fn();
const sampleDocumentEvidence = vi.fn();
const listAllDocumentEvidence = vi.fn();
const verifyCitations = vi.fn();
const logAIUsage = vi.fn();
const aiCompare = vi.fn();
const aiStreamCompare = vi.fn();
const aiTimeline = vi.fn();

vi.mock('../../../config/prisma', () => ({
  prisma: {
    judgmentComparison: {
      create: (...args: unknown[]) => judgmentComparisonCreate(...args),
      findMany: (...args: unknown[]) => judgmentComparisonFindMany(...args),
      count: (...args: unknown[]) => judgmentComparisonCount(...args),
      findFirst: (...args: unknown[]) => judgmentComparisonFindFirst(...args),
      deleteMany: (...args: unknown[]) => judgmentComparisonDeleteMany(...args),
    },
    document: {
      findMany: (...args: unknown[]) => documentFindMany(...args),
      findFirst: (...args: unknown[]) => documentFindFirst(...args),
    },
    legalTimelineEvent: {
      findMany: (...args: unknown[]) => legalTimelineFindMany(...args),
      deleteMany: (...args: unknown[]) => legalTimelineDeleteMany(...args),
      createMany: (...args: unknown[]) => legalTimelineCreateMany(...args),
    },
    aIUsageLog: {
      findFirst: (...args: unknown[]) => aiUsageFindFirst(...args),
    },
    $transaction: (...args: unknown[]) => prismaTransaction(...args),
  },
}));

vi.mock('../../../services/retrieval.service', () => ({
  assertOwnedDocuments: (...args: unknown[]) => assertOwnedDocuments(...args),
  sampleDocumentEvidence: (...args: unknown[]) => sampleDocumentEvidence(...args),
  listAllDocumentEvidence: (...args: unknown[]) => listAllDocumentEvidence(...args),
}));

vi.mock('../../../services/citation.service', async () => {
  const actual = await vi.importActual<typeof import('../../../services/citation.service')>(
    '../../../services/citation.service',
  );
  return {
    ...actual,
    verifyCitations: (...args: unknown[]) => verifyCitations(...args),
  };
});

vi.mock('../../../services/usage.service', () => ({
  logAIUsage: (...args: unknown[]) => logAIUsage(...args),
}));

vi.mock('../../../services/aiClient.service', () => ({
  aiClient: {
    compare: (...args: unknown[]) => aiCompare(...args),
    streamCompare: (...args: unknown[]) => aiStreamCompare(...args),
    timeline: (...args: unknown[]) => aiTimeline(...args),
  },
}));

import {
  clearComparisons,
  compareDocuments,
  deleteComparison,
  extractTimeline,
  getComparison,
  getTimeline,
  listComparisons,
  streamComparison,
} from '../analysis.service';

const USER_ID = 'user-1111-1111-4111-8111-111111111111';
const DOC_A = 'aaaa1111-1111-4111-8111-111111111111';
const DOC_B = 'bbbb2222-2222-4222-8222-222222222222';
const COMP_ID = 'cccc3333-3333-4333-8333-333333333333';

const SAMPLE_COMPARISON = {
  cases: [
    {
      documentId: DOC_A,
      title: 'Aarav Mehta v. State of Maharashtra',
      facts: 'Facts A',
      legalIssues: ['Anticipatory bail'],
      arguments: 'Arg A',
      reasoning: 'Reasoning A',
      provisions: ['Section 438 CrPC'],
      decision: 'Allowed',
    },
    {
      documentId: DOC_B,
      title: 'Priya Nair v. Union Trading Company',
      facts: 'Facts B',
      legalIssues: ['Quashing of FIR'],
      arguments: 'Arg B',
      reasoning: 'Reasoning B',
      provisions: ['Section 482 CrPC'],
      decision: 'Dismissed',
    },
  ],
  similarities: ['Both discuss documentary evidence.'],
  differences: ['Bail granted in Case A; petition dismissed in Case B.'],
  conflicts: [],
  conclusion: 'Case outcomes differed on stage of investigation.',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('judgment comparison persistence & history', () => {
  it('persists completed comparisons in compareDocuments with deduplicated documentIds and metadata', async () => {
    const createdAt = new Date('2026-12-05T10:00:00.000Z');
    assertOwnedDocuments.mockResolvedValue([
      { id: DOC_A, title: 'Aarav Mehta v. State of Maharashtra', status: 'PROCESSED', processedAt: createdAt },
      { id: DOC_B, title: 'Priya Nair v. Union Trading Company', status: 'PROCESSED', processedAt: createdAt },
    ]);
    sampleDocumentEvidence.mockImplementation(async (_u: string, docId: string) => [
      { id: `chunk-${docId}`, documentId: docId, pageNumber: 1, paragraphNumber: 1, text: 'Passage text.' },
    ]);
    aiCompare.mockResolvedValue({
      comparison: SAMPLE_COMPARISON,
      citedChunkIds: [`chunk-${DOC_A}`],
      provider: 'openrouter',
      model: 'test-model',
      usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
    });
    verifyCitations.mockResolvedValue({
      citations: [
        {
          chunkId: `chunk-${DOC_A}`,
          documentId: DOC_A,
          documentTitle: 'Aarav Mehta v. State of Maharashtra',
          pageNumber: 1,
          paragraphNumber: 1,
          excerpt: 'Passage text.',
          verified: true,
          rank: 1,
        },
      ],
      rejectedIds: [],
      unknownIds: [],
    });
    judgmentComparisonCreate.mockResolvedValue({
      id: COMP_ID,
      title: 'Aarav Mehta v. State of Maharashtra vs Priya Nair v. Union Trading Company',
      focus: 'bail conditions',
      documentIds: [DOC_A, DOC_B],
      documentTitles: ['Aarav Mehta v. State of Maharashtra', 'Priya Nair v. Union Trading Company'],
      comparison: SAMPLE_COMPARISON,
      citations: [{ chunkId: `chunk-${DOC_A}`, documentId: DOC_A, pageNumber: 1, paragraphNumber: 1, excerpt: 'Passage text.', verified: true, rank: 1 }],
      insufficientEvidence: false,
      createdAt,
      updatedAt: createdAt,
    });

    const result = await compareDocuments(USER_ID, [DOC_A, DOC_B, DOC_A], '  bail conditions  ');

    expect(assertOwnedDocuments).toHaveBeenCalledWith(USER_ID, [DOC_A, DOC_B]);
    expect(judgmentComparisonCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ownerId: USER_ID,
        focus: 'bail conditions',
        documentIds: [DOC_A, DOC_B],
        documentTitles: ['Aarav Mehta v. State of Maharashtra', 'Priya Nair v. Union Trading Company'],
      }),
    });
    expect(result).toMatchObject({
      id: COMP_ID,
      focus: 'bail conditions',
      documentIds: [DOC_A, DOC_B],
      availableDocumentIds: [DOC_A, DOC_B],
      generatedAt: createdAt.toISOString(),
    });
  });

  it('persists streamed comparisons and emits the saved record id on done', async () => {
    const createdAt = new Date('2026-12-05T10:05:00.000Z');
    assertOwnedDocuments.mockResolvedValue([
      { id: DOC_A, title: 'Case One', status: 'PROCESSED', processedAt: createdAt },
      { id: DOC_B, title: 'Case Two', status: 'PROCESSED', processedAt: createdAt },
    ]);
    sampleDocumentEvidence.mockImplementation(async (_u: string, docId: string) => [
      { id: `chunk-${docId}`, documentId: docId, pageNumber: 1, paragraphNumber: 1, text: 'Passage.' },
    ]);
    aiStreamCompare.mockImplementation(async function* () {
      yield { event: 'stage', data: { stage: 'analyzing', message: 'Comparing...' } };
      yield {
        event: 'done',
        data: {
          comparison: SAMPLE_COMPARISON,
          citedChunkIds: [],
          provider: 'mock',
          model: 'mock',
          usage: {},
        },
      };
    });
    verifyCitations.mockResolvedValue({ citations: [], rejectedIds: [], unknownIds: [] });
    judgmentComparisonCreate.mockResolvedValue({
      id: COMP_ID,
      title: 'Case One vs Case Two',
      focus: null,
      documentIds: [DOC_A, DOC_B],
      documentTitles: ['Case One', 'Case Two'],
      comparison: SAMPLE_COMPARISON,
      citations: [],
      insufficientEvidence: false,
      createdAt,
      updatedAt: createdAt,
    });

    const events: Array<{ event: string; data: Record<string, unknown> }> = [];
    const saved = await streamComparison(USER_ID, [DOC_A, DOC_B], undefined, (event, data) => {
      events.push({ event, data });
    });

    expect(saved.id).toBe(COMP_ID);
    const doneEvent = events.find((e) => e.event === 'done');
    expect(doneEvent?.data).toMatchObject({ id: COMP_ID, title: 'Case One vs Case Two' });
  });

  it('lists comparisons scoped to the owner with summary counts and search filter', async () => {
    const createdAt = new Date('2026-12-05T10:10:00.000Z');
    judgmentComparisonFindMany.mockResolvedValue([
      {
        id: COMP_ID,
        title: 'Aarav Mehta vs Priya Nair',
        focus: 'bail',
        documentIds: [DOC_A, DOC_B],
        documentTitles: ['Aarav Mehta', 'Priya Nair'],
        comparison: SAMPLE_COMPARISON,
        citations: [{ chunkId: 'c1' }, { chunkId: 'c2' }],
        createdAt,
        updatedAt: createdAt,
      },
    ]);
    judgmentComparisonCount.mockResolvedValue(1);

    const res = await listComparisons(USER_ID, { page: 1, limit: 10, skip: 0, take: 10, query: 'bail' });

    expect(judgmentComparisonFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ownerId: USER_ID,
          OR: [
            { title: { contains: 'bail', mode: 'insensitive' } },
            { focus: { contains: 'bail', mode: 'insensitive' } },
          ],
        },
      }),
    );
    expect(res.items[0]).toMatchObject({
      id: COMP_ID,
      caseCount: 2,
      similarityCount: 1,
      differenceCount: 1,
      conflictCount: 0,
      citationCount: 2,
    });
    expect(res.pagination.total).toBe(1);
  });

  it('retrieves a saved comparison and filters availableDocumentIds to ready owned documents', async () => {
    const createdAt = new Date('2026-12-05T10:15:00.000Z');
    judgmentComparisonFindFirst.mockResolvedValue({
      id: COMP_ID,
      ownerId: USER_ID,
      title: 'Case A vs Case B',
      focus: null,
      documentIds: [DOC_A, DOC_B],
      documentTitles: ['Case A', 'Case B'],
      comparison: SAMPLE_COMPARISON,
      citations: [],
      insufficientEvidence: false,
      createdAt,
      updatedAt: createdAt,
    });
    documentFindMany.mockResolvedValue([{ id: DOC_A, status: 'PROCESSED', processedAt: createdAt }]);

    const detail = await getComparison(USER_ID, COMP_ID);

    expect(detail.documentIds).toEqual([DOC_A, DOC_B]);
    expect(detail.availableDocumentIds).toEqual([DOC_A]);
  });

  it('throws NotFoundError when reading or deleting a comparison that is missing or owned by another user', async () => {
    judgmentComparisonFindFirst.mockResolvedValue(null);
    await expect(getComparison(USER_ID, COMP_ID)).rejects.toThrow('Comparison not found');

    judgmentComparisonDeleteMany.mockResolvedValue({ count: 0 });
    await expect(deleteComparison(USER_ID, COMP_ID)).rejects.toThrow('Comparison not found');
  });

  it('clears all comparisons for the user', async () => {
    judgmentComparisonDeleteMany.mockResolvedValue({ count: 3 });
    await expect(clearComparisons(USER_ID)).resolves.toEqual({ deleted: 3 });
    expect(judgmentComparisonDeleteMany).toHaveBeenCalledWith({ where: { ownerId: USER_ID } });
  });
});

describe('legal timeline auto-extraction and persistence', () => {
  it('auto-extracts timeline events on first getTimeline when none are cached and no prior attempt exists', async () => {
    const processedAt = new Date('2026-12-05T10:00:00.000Z');
    documentFindFirst.mockResolvedValue({
      id: DOC_A,
      title: 'Aarav Mehta v. State of Maharashtra',
      status: 'PROCESSED',
      processedAt,
      summary: null,
    });
    legalTimelineFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'evt-1',
        eventDate: new Date('2021-01-01T00:00:00.000Z'),
        dateText: 'January 2021',
        description: 'Investors deposited funds between January 2021 and June 2022.',
        pageNumber: 1,
        sourceExcerpt: 'Approximately Rs. 4.2 crore was collected between January 2021 and June 2022.',
      },
    ]);
    aiUsageFindFirst.mockResolvedValue(null);
    listAllDocumentEvidence.mockResolvedValue([
      {
        id: 'chunk-1',
        documentId: DOC_A,
        pageNumber: 1,
        paragraphNumber: 2,
        text: 'Approximately Rs. 4.2 crore was collected between January 2021 and June 2022.',
      },
    ]);
    aiTimeline.mockResolvedValue({
      events: [
        {
          dateText: 'January 2021',
          eventDate: '2021-01-01',
          description: 'Investors deposited funds between January 2021 and June 2022.',
          pageNumber: 1,
          chunkId: 'chunk-1',
        },
      ],
      provider: 'regex-legal-timeline',
      model: 'rule-based-v1',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    });
    prismaTransaction.mockImplementation(async (ops: unknown[]) => ops);

    const res = await getTimeline(USER_ID, DOC_A);

    expect(listAllDocumentEvidence).toHaveBeenCalledWith(USER_ID, DOC_A);
    expect(aiTimeline).toHaveBeenCalledTimes(1);
    expect(logAIUsage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'TIMELINE', documentId: DOC_A }));
    expect(res.generated).toBe(true);
    expect(res.events).toHaveLength(1);
    expect(res.events[0]?.dateText).toBe('January 2021');
  });

  it('does not re-run extraction when a prior TIMELINE run succeeded with zero dated events', async () => {
    const processedAt = new Date('2026-12-05T10:00:00.000Z');
    documentFindFirst.mockResolvedValue({
      id: DOC_A,
      title: 'Undated Procedural Order',
      status: 'PROCESSED',
      processedAt,
      summary: null,
    });
    legalTimelineFindMany.mockResolvedValue([]);
    aiUsageFindFirst.mockResolvedValue({ id: 'usage-1' });

    const res = await getTimeline(USER_ID, DOC_A);

    expect(aiTimeline).not.toHaveBeenCalled();
    expect(res.generated).toBe(true);
    expect(res.events).toEqual([]);
  });

  it('extractTimeline preserves fallback pageNumber and centers sourceExcerpt on the date', async () => {
    const processedAt = new Date('2026-12-05T10:00:00.000Z');
    const longPrefix = 'Opening background narrative. '.repeat(20);
    const fullText = `${longPrefix}The notice was served on 2 February 2023 cleanly.`;
    documentFindFirst.mockResolvedValue({
      id: DOC_A,
      title: 'Priya Nair',
      status: 'PROCESSED',
      processedAt,
      summary: null,
    });
    listAllDocumentEvidence.mockResolvedValue([
      { id: 'chunk-9', documentId: DOC_A, pageNumber: 2, paragraphNumber: 4, text: fullText },
    ]);
    aiTimeline.mockResolvedValue({
      events: [
        {
          dateText: '2 February 2023',
          eventDate: '2023-02-02',
          description: 'The notice was served on 2 February 2023 cleanly.',
          pageNumber: 2,
          chunkId: 'chunk-9',
        },
      ],
      provider: 'regex-legal-timeline',
      model: 'rule-based-v1',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    });
    prismaTransaction.mockImplementation(async (ops: unknown[]) => ops);
    legalTimelineFindMany.mockResolvedValue([]);

    await extractTimeline(USER_ID, DOC_A);

    expect(legalTimelineCreateMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          pageNumber: 2,
          sourceExcerpt: expect.stringContaining('2 February 2023'),
        }),
      ],
    });
  });
});
