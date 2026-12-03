import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.fn();

vi.mock('../../config/prisma', () => ({
  prisma: {
    documentChunk: {
      findMany: (...args: unknown[]) => findMany(...args),
    },
  },
}));

vi.mock('../../config/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { applyVerifiedCitations, verifyCitations, type VerifiedCitation } from '../citation.service';

const OWNED_CHUNK = '11111111-1111-4111-8111-111111111111';
const FOREIGN_CHUNK = '22222222-2222-4222-8222-222222222222';
const NOT_RETRIEVED = '33333333-3333-4333-8333-333333333333';

function record(id: string, text = 'The appellant shall be released on bail.') {
  return {
    id,
    pageNumber: 3,
    paragraphIndex: 1,
    text,
    document: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'Aarav Mehta v. State of Maharashtra',
      caseRef: null,
      metadata: {
        court: 'Supreme Court of India (Illustrative)',
        caseNumber: 'Criminal Appeal No. 0001 of 2024',
        decisionDate: new Date('2024-03-15T00:00:00.000Z'),
      },
    },
  };
}

beforeEach(() => {
  findMany.mockReset();
});

describe('verifyCitations', () => {
  it('only looks up candidate IDs and drops IDs that were not retrieved for this question', async () => {
    findMany.mockResolvedValue([record(OWNED_CHUNK)]);
    const candidates = [{ id: OWNED_CHUNK }, { id: FOREIGN_CHUNK }];

    const result = await verifyCitations([OWNED_CHUNK, FOREIGN_CHUNK, NOT_RETRIEVED, OWNED_CHUNK], candidates, 'user-1');

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: { in: [OWNED_CHUNK, FOREIGN_CHUNK] },
        document: { ownerId: 'user-1', deletedAt: null },
      },
    });
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({
      chunkId: OWNED_CHUNK,
      pageNumber: 3,
      paragraphNumber: 1,
      verified: true,
      rank: 1,
    });
    expect(result.rejectedIds).toEqual(expect.arrayContaining([FOREIGN_CHUNK, NOT_RETRIEVED]));
  });

  it('does not trust a candidate that the database does not return for this owner', async () => {
    findMany.mockResolvedValue([]);

    const result = await verifyCitations([FOREIGN_CHUNK], [{ id: FOREIGN_CHUNK }], 'user-1');

    expect(result.citations).toEqual([]);
    expect(result.unknownIds).toEqual([FOREIGN_CHUNK]);
    expect(result.rejectedIds).toEqual([FOREIGN_CHUNK]);
  });

  it('skips the database entirely when every cited ID is outside the candidate set', async () => {
    const result = await verifyCitations([NOT_RETRIEVED], [{ id: OWNED_CHUNK }], 'user-1');

    expect(findMany).not.toHaveBeenCalled();
    expect(result.citations).toEqual([]);
    expect(result.rejectedIds).toEqual([NOT_RETRIEVED]);
  });

  it('derives page and excerpt from the stored chunk, never from the model', async () => {
    findMany.mockResolvedValue([record(OWNED_CHUNK, 'Stored passage text.')]);

    const result = await verifyCitations([OWNED_CHUNK], [{ id: OWNED_CHUNK }], 'user-1');

    expect(result.citations[0]?.excerpt).toBe('Stored passage text.');
    expect(result.citations[0]?.court).toBe('Supreme Court of India (Illustrative)');
    expect(result.citations[0]?.decisionDate).toBe('2024-03-15T00:00:00.000Z');
  });
});

describe('applyVerifiedCitations', () => {
  const citation: VerifiedCitation = {
    chunkId: OWNED_CHUNK,
    documentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    documentTitle: 'Aarav Mehta v. State of Maharashtra',
    caseName: null,
    court: null,
    caseNumber: null,
    decisionDate: null,
    pageNumber: 3,
    paragraphNumber: 1,
    excerpt: 'The appellant shall be released on bail.',
    verified: true,
    rank: 1,
  };

  it('numbers verified markers and removes unverifiable ones', () => {
    const content = `Bail was granted [[chunk:${OWNED_CHUNK}]]. A fabricated source [[chunk:${FOREIGN_CHUNK}]] is removed.`;
    const result = applyVerifiedCitations(content, [citation]);

    expect(result.content).toContain('Bail was granted [1].');
    expect(result.content).toContain('A fabricated source  is removed.');
    expect(result.content).not.toContain('[[chunk:');
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]?.rank).toBe(1);
  });

  it('rewrites bare verified IDs and ignores bare unverified IDs', () => {
    const result = applyVerifiedCitations(
      `See ${OWNED_CHUNK} and ${FOREIGN_CHUNK} for details.`,
      [citation],
    );

    expect(result.content).toContain('See [1]');
    expect(result.content).toContain(FOREIGN_CHUNK);
    expect(result.citations).toHaveLength(1);
  });

  it('removes every marker when nothing was verified', () => {
    const result = applyVerifiedCitations('Answer [[chunk:not-a-real-id]] tail', []);
    expect(result.content).toBe('Answer  tail');
    expect(result.citations).toEqual([]);
  });
});
