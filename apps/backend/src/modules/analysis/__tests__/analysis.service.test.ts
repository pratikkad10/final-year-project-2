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
const judgmentSummaryFindFirst = vi.fn();
const judgmentSummaryFindMany = vi.fn();
const judgmentSummaryCount = vi.fn();
const judgmentSummaryCreate = vi.fn();
const judgmentSummaryUpdateMany = vi.fn();
const judgmentSummaryUpdate = vi.fn();
const judgmentSummaryDelete = vi.fn();
const documentUpdate = vi.fn();
const prismaTransaction = vi.fn();

const assertOwnedDocuments = vi.fn();
const sampleDocumentEvidence = vi.fn();
const listAllDocumentEvidence = vi.fn();
const verifyCitations = vi.fn();
const logAIUsage = vi.fn();
const aiCompare = vi.fn();
const aiStreamCompare = vi.fn();
const aiSummarize = vi.fn();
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
    judgmentSummary: {
      findFirst: (...args: unknown[]) => judgmentSummaryFindFirst(...args),
      findMany: (...args: unknown[]) => judgmentSummaryFindMany(...args),
      count: (...args: unknown[]) => judgmentSummaryCount(...args),
      create: (...args: unknown[]) => judgmentSummaryCreate(...args),
      updateMany: (...args: unknown[]) => judgmentSummaryUpdateMany(...args),
      update: (...args: unknown[]) => judgmentSummaryUpdate(...args),
      delete: (...args: unknown[]) => judgmentSummaryDelete(...args),
    },
    document: {
      findMany: (...args: unknown[]) => documentFindMany(...args),
      findFirst: (...args: unknown[]) => documentFindFirst(...args),
      update: (...args: unknown[]) => documentUpdate(...args),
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
    summarize: (...args: unknown[]) => aiSummarize(...args),
    timeline: (...args: unknown[]) => aiTimeline(...args),
  },
}));

import {
  activateSummaryVersion,
  buildManualComparison,
  clearComparisons,
  compareDocuments,
  deleteComparison,
  extractTimeline,
  generateSummary,
  getCachedSummary,
  getComparison,
  getTimeline,
  listComparisons,
  listSummaries,
  saveManualComparisonSnapshot,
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

describe('comparison DB cache & summary version history', () => {
  it('returns cached comparison regardless of document selection order when refresh is false', async () => {
    const createdAt = new Date('2026-12-05T10:00:00.000Z');
    assertOwnedDocuments.mockResolvedValue([
      { id: DOC_A, title: 'Case A', status: 'PROCESSED', processedAt: createdAt },
      { id: DOC_B, title: 'Case B', status: 'PROCESSED', processedAt: createdAt },
    ]);
    judgmentComparisonFindFirst.mockImplementation(async (args: { where: { cacheKey: string } }) => ({
      id: COMP_ID,
      ownerId: USER_ID,
      title: 'Case A vs Case B',
      focus: 'bail',
      cacheKey: args.where.cacheKey,
      sourceSignature: null,
      provider: 'openrouter',
      model: 'test-model',
      version: 1,
      documentIds: [DOC_A, DOC_B],
      documentTitles: ['Case A', 'Case B'],
      comparison: SAMPLE_COMPARISON,
      citations: [],
      insufficientEvidence: false,
      createdAt,
      updatedAt: createdAt,
    }));

    // Request in reverse document order with uppercase/extra-whitespace focus
    const res = await compareDocuments(USER_ID, [DOC_B, DOC_A], '  BAIL  ', false);

    expect(aiCompare).not.toHaveBeenCalled();
    expect(sampleDocumentEvidence).not.toHaveBeenCalled();
    expect(res.cached).toBe(true);
    expect(res.comparison.cases[0]?.documentId).toBe(DOC_B);
    expect(res.comparison.cases[1]?.documentId).toBe(DOC_A);
  });

  it('bypasses comparison cache and saves a new version when refresh=true', async () => {
    const createdAt = new Date('2026-12-05T10:00:00.000Z');
    assertOwnedDocuments.mockResolvedValue([
      { id: DOC_A, title: 'Case A', status: 'PROCESSED', processedAt: createdAt },
      { id: DOC_B, title: 'Case B', status: 'PROCESSED', processedAt: createdAt },
    ]);
    sampleDocumentEvidence.mockImplementation(async (_u: string, docId: string) => [
      { id: `chunk-${docId}`, documentId: docId, pageNumber: 1, paragraphNumber: 1, text: 'Passage text.' },
    ]);
    aiCompare.mockResolvedValue({
      comparison: SAMPLE_COMPARISON,
      citedChunkIds: [],
      provider: 'openrouter',
      model: 'test-model',
      usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
    });
    verifyCitations.mockResolvedValue({ citations: [], rejectedIds: [], unknownIds: [] });
    judgmentComparisonCount.mockResolvedValue(1);
    judgmentComparisonCreate.mockResolvedValue({
      id: 'dddd4444-4444-4444-8444-444444444444',
      title: 'Case A vs Case B',
      focus: 'bail',
      documentIds: [DOC_A, DOC_B],
      documentTitles: ['Case A', 'Case B'],
      comparison: SAMPLE_COMPARISON,
      citations: [],
      insufficientEvidence: false,
      version: 2,
      provider: 'openrouter',
      model: 'test-model',
      createdAt,
      updatedAt: createdAt,
    });

    const res = await compareDocuments(USER_ID, [DOC_A, DOC_B], 'bail', true);

    expect(aiCompare).toHaveBeenCalledTimes(1);
    expect(res.cached).toBe(false);
    expect(res.version).toBe(2);
  });

  it('loads cached summary from DB without calling AI unless refresh=true, preserving old versions', async () => {
    const createdAt = new Date('2026-12-05T10:00:00.000Z');
    documentFindFirst.mockResolvedValue({
      id: DOC_A,
      title: 'Case A',
      status: 'PROCESSED',
      processedAt: createdAt,
      summary: { caseOverview: 'Old cached overview.', decision: 'Allowed', citations: [] },
    });
    judgmentSummaryFindFirst.mockResolvedValue({
      id: 'sum-v1',
      ownerId: USER_ID,
      documentId: DOC_A,
      version: 1,
      isActive: true,
      summary: { caseOverview: 'Stored DB overview.', parties: 'A v. B', facts: 'Facts', legalIssues: ['Bail'], arguments: 'Args', provisions: [], reasoning: 'Reason', decision: 'Allowed', observations: [], citations: [] },
      citations: [],
      insufficientEvidence: false,
      provider: 'openrouter',
      model: 'test-model',
      sourceProcessedAt: createdAt,
      createdAt,
    });
    judgmentSummaryCount.mockResolvedValue(1);
    sampleDocumentEvidence.mockResolvedValue([]);

    const cachedOnly = await getCachedSummary(USER_ID, DOC_A);
    expect(cachedOnly.exists).toBe(true);
    expect(cachedOnly.summary?.cached).toBe(true);
    expect(aiSummarize).not.toHaveBeenCalled();

    const fetched = await generateSummary(USER_ID, DOC_A, false);
    expect(fetched.cached).toBe(true);
    expect(aiSummarize).not.toHaveBeenCalled();

    // Regenerate -> creates version 2 while keeping v1 in JudgmentSummary
    sampleDocumentEvidence.mockResolvedValue([
      { id: 'chunk-1', documentId: DOC_A, pageNumber: 1, paragraphNumber: 1, text: 'Updated passage.' },
    ]);
    aiSummarize.mockResolvedValue({
      summary: {
        caseOverview: 'Refreshed overview.',
        parties: 'A v. B',
        facts: 'Facts.',
        legalIssues: ['Bail'],
        arguments: 'Args.',
        provisions: ['Sec 438 CrPC'],
        reasoning: 'Reasoning.',
        decision: 'Allowed',
        observations: [],
      },
      citedChunkIds: ['chunk-1'],
      provider: 'openrouter',
      model: 'test-model',
      usage: { promptTokens: 50, completionTokens: 40, totalTokens: 90 },
    });
    verifyCitations.mockResolvedValue({ citations: [], rejectedIds: [], unknownIds: [] });
    prismaTransaction.mockImplementation(async (ops: unknown[]) => ops);
    judgmentSummaryCount.mockResolvedValue(2);

    const regenerated = await generateSummary(USER_ID, DOC_A, true);
    expect(aiSummarize).toHaveBeenCalledTimes(1);
    expect(regenerated.cached).toBe(false);
    expect(regenerated.version).toBe(2);
    expect(judgmentSummaryUpdateMany).toHaveBeenCalledWith({
      where: { documentId: DOC_A, ownerId: USER_ID, isActive: true },
      data: { isActive: false },
    });
    expect(judgmentSummaryCreate).toHaveBeenCalled();
  });

  it('activates a prior summary version cleanly without calling AI and lists summaries', async () => {
    const createdAt = new Date('2026-12-05T10:00:00.000Z');
    documentFindFirst.mockResolvedValue({
      id: DOC_A,
      title: 'Case A',
      status: 'PROCESSED',
      processedAt: createdAt,
      summary: null,
    });
    judgmentSummaryFindFirst.mockResolvedValue({
      id: 'sum-v1',
      ownerId: USER_ID,
      documentId: DOC_A,
      version: 1,
      isActive: false,
      summary: { caseOverview: 'V1 overview', legalIssues: ['Issue 1'], decision: 'Allowed' },
      citations: [],
      provider: 'openrouter',
      model: 'model-v1',
      createdAt,
    });
    prismaTransaction.mockImplementation(async (ops: unknown[]) => ops);
    judgmentSummaryCount.mockResolvedValue(2);
    sampleDocumentEvidence.mockResolvedValue([]);

    const activated = await activateSummaryVersion(USER_ID, DOC_A, 'sum-v1');
    expect(activated.version).toBe(1);
    expect(documentUpdate).toHaveBeenCalled();

    judgmentSummaryFindMany.mockResolvedValue([
      {
        id: 'sum-v1',
        documentId: DOC_A,
        version: 1,
        summary: { caseOverview: 'V1 overview', legalIssues: ['Issue 1'], decision: 'Allowed' },
        citations: [],
        provider: 'openrouter',
        model: 'model-v1',
        totalTokens: 90,
        createdAt,
        document: {
          id: DOC_A,
          title: 'Case A',
          status: 'PROCESSED',
          metadata: { court: 'Supreme Court', caseNumber: '123/2024', decisionDate: createdAt },
          _count: { summaries: 2 },
        },
      },
    ]);
    judgmentSummaryCount.mockResolvedValue(1);
    const listed = await listSummaries(USER_ID, { page: 1, limit: 10, skip: 0, take: 10 });
    expect(listed.items[0]?.documentTitle).toBe('Case A');
    expect(listed.items[0]?.versionCount).toBe(2);
  });
});

describe('manual side-by-side comparison (O(N) DB reuse, zero AI calls)', () => {
  it('builds manual side-by-side comparison for >4 judgments directly from DB with shared provisions and zero AI calls', async () => {
    const ids = [
      DOC_A,
      DOC_B,
      'eeee5555-5555-4555-8555-555555555555',
      'ffff6666-6666-4666-8666-666666666666',
      '11117777-7777-4777-8777-777777777777',
    ];
    const processedAt = new Date('2026-12-06T08:00:00.000Z');
    assertOwnedDocuments.mockResolvedValue(
      ids.map((id, idx) => ({ id, title: `Judgment ${idx + 1}`, status: 'PROCESSED', processedAt })),
    );
    documentFindMany.mockResolvedValue(
      ids.map((id, idx) => ({
        id,
        title: `Judgment ${idx + 1}`,
        pageCount: 4 + idx,
        processedAt,
        summary: null,
        keyIssues: ['Anticipatory bail'],
        decision: idx % 2 === 0 ? 'Allowed' : 'Dismissed',
        metadata: {
          court: 'Supreme Court of India',
          caseNumber: `CrlA ${idx + 1}/2025`,
          decisionDate: processedAt,
          judges: idx < 2 ? ['Justice A. Sharma'] : ['Justice B. Verma'],
          petitioners: [`Petitioner ${idx + 1}`],
          respondents: ['State'],
          acts: ['Code of Criminal Procedure, 1973'],
          sections: ['Section 438 CrPC'],
          keywords: ['bail'],
        },
        summaries:
          idx === 4
            ? []
            : [
                {
                  version: 1,
                  provider: 'openrouter',
                  model: 'test-model',
                  summary: {
                    caseOverview: `Overview ${idx + 1}`,
                    parties: `Party ${idx + 1} v. State`,
                    facts: `Facts ${idx + 1}`,
                    legalIssues: ['Anticipatory bail'],
                    arguments: `Arguments ${idx + 1}`,
                    provisions: ['Section 438 CrPC'],
                    reasoning: `Reasoning ${idx + 1}`,
                    decision: idx % 2 === 0 ? 'Allowed' : 'Dismissed',
                    observations: [],
                  },
                  citations: [],
                },
              ],
        _count: { legalEntities: 3, timelineEvents: 2 },
      })),
    );
    judgmentComparisonFindFirst.mockResolvedValue(null);

    const matrix = await buildManualComparison(USER_ID, ids);

    expect(aiCompare).not.toHaveBeenCalled();
    expect(aiSummarize).not.toHaveBeenCalled();
    expect(matrix.mode).toBe('manual');
    expect(matrix.cases).toHaveLength(5);
    expect(matrix.missingSummaryDocumentIds).toEqual([ids[4]]);
    expect(matrix.overlaps.sharedProvisions.map((p) => p.label)).toContain('Section 438 CrPC');
    expect(matrix.overlaps.sharedJudges.map((j) => j.label)).toEqual(['Justice B. Verma', 'Justice A. Sharma']);
  });

  it('saves an explicit manual comparison snapshot with totalTokens=0 without triggering AI', async () => {
    const processedAt = new Date('2026-12-06T08:00:00.000Z');
    assertOwnedDocuments.mockResolvedValue([
      { id: DOC_A, title: 'Case A', status: 'PROCESSED', processedAt },
      { id: DOC_B, title: 'Case B', status: 'PROCESSED', processedAt },
    ]);
    documentFindMany.mockResolvedValue([
      {
        id: DOC_A,
        title: 'Case A',
        pageCount: 3,
        processedAt,
        summary: null,
        keyIssues: ['Bail'],
        decision: 'Allowed',
        metadata: null,
        summaries: [],
        _count: { legalEntities: 1, timelineEvents: 1 },
      },
      {
        id: DOC_B,
        title: 'Case B',
        pageCount: 3,
        processedAt,
        summary: null,
        keyIssues: ['Bail'],
        decision: 'Dismissed',
        metadata: null,
        summaries: [],
        _count: { legalEntities: 1, timelineEvents: 1 },
      },
    ]);
    judgmentComparisonFindFirst.mockResolvedValue(null);
    judgmentComparisonCount.mockResolvedValue(0);
    judgmentComparisonCreate.mockResolvedValue({
      id: COMP_ID,
      title: 'Case A vs Case B',
      focus: 'Manual side-by-side',
      documentIds: [DOC_A, DOC_B],
      documentTitles: ['Case A', 'Case B'],
      version: 1,
      createdAt: processedAt,
      updatedAt: processedAt,
    });

    const saved = await saveManualComparisonSnapshot(USER_ID, [DOC_A, DOC_B]);

    expect(aiCompare).not.toHaveBeenCalled();
    expect(judgmentComparisonCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'manual',
        model: 'database-matrix',
        totalTokens: 0,
        cacheKey: expect.stringMatching(/^manual:/),
      }),
    });
    expect(saved.provider).toBe('manual');
  });

  it('scopes listSummaries strictly to LIBRARY documents so comparison-only uploads remain hidden', async () => {
    judgmentSummaryFindMany.mockResolvedValue([]);
    judgmentSummaryCount.mockResolvedValue(0);

    await listSummaries(USER_ID, { page: 1, limit: 10, skip: 0, take: 10 });

    expect(judgmentSummaryFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ownerId: USER_ID,
          isActive: true,
          document: expect.objectContaining({ deletedAt: null, scope: 'LIBRARY' }),
        }),
      }),
    );
  });
});
