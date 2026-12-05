import { beforeEach, describe, expect, it, vi } from 'vitest';

const streamAnswer = vi.fn();
const logAIUsage = vi.fn();
const verifyCitations = vi.fn();

vi.mock('../aiClient.service', () => ({
  aiClient: {
    streamAnswer: (...args: unknown[]) => streamAnswer(...args),
  },
}));

vi.mock('../usage.service', () => ({
  assertTokenBudget: vi.fn(),
  logAIUsage: (...args: unknown[]) => logAIUsage(...args),
}));

vi.mock('../citation.service', async () => {
  const actual = await vi.importActual<typeof import('../citation.service')>('../citation.service');
  return {
    ...actual,
    verifyCitations: (...args: unknown[]) => verifyCitations(...args),
  };
});

vi.mock('../../config/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { NO_EVIDENCE_ANSWER, streamGroundedAnswer } from '../rag.service';
import type { RetrievedChunk } from '../retrieval.service';

const sampleChunk: RetrievedChunk = {
  id: '11111111-1111-4111-8111-111111111111',
  documentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  documentTitle: 'Priya Nair v. Union Trading',
  court: 'Kerala High Court',
  caseNumber: 'CrlA 245/2023',
  decisionDate: null,
  pageNumber: 3,
  paragraphNumber: 1,
  chunkIndex: 0,
  text: 'Section 142 proviso allows condoning delay for cheque dishonour complaints.',
  score: 0.9,
  rrfScore: 0.05,
};

beforeEach(() => {
  streamAnswer.mockReset();
  logAIUsage.mockReset();
  verifyCitations.mockReset();
});

describe('streamGroundedAnswer', () => {
  it('refuses immediately without calling the LLM when no chunks match', async () => {
    const result = await streamGroundedAnswer({
      userId: 'user-1',
      question: 'what is apple?',
      chunks: [],
      scope: 'library',
      usageKind: 'SEARCH',
    });

    expect(streamAnswer).not.toHaveBeenCalled();
    expect(verifyCitations).not.toHaveBeenCalled();
    expect(result.insufficientEvidence).toBe(true);
    expect(result.citations).toEqual([]);
    expect(result.content).toBe(NO_EVIDENCE_ANSWER);
  });

  it('never infers or attaches citations when the LLM refuses with insufficientEvidence', async () => {
    streamAnswer.mockImplementation(async function* () {
      yield {
        event: 'done',
        data: {
          answer: 'I cannot answer this because the retrieved judgment passages do not address your question.',
          citedChunkIds: [],
          insufficientEvidence: true,
          evidenceQuality: 'insufficient',
          provider: 'openrouter',
          model: 'test-model',
          usage: { promptTokens: 50, completionTokens: 15, totalTokens: 65 },
        },
      };
    });

    const result = await streamGroundedAnswer({
      userId: 'user-1',
      question: 'what is apple?',
      chunks: [sampleChunk],
      scope: 'library',
      usageKind: 'CHAT',
    });

    expect(verifyCitations).not.toHaveBeenCalled();
    expect(result.insufficientEvidence).toBe(true);
    expect(result.evidenceQuality).toBe('insufficient');
    expect(result.citations).toEqual([]);
  });

  it('verifies cited chunks and numbers references on grounded answers', async () => {
    verifyCitations.mockResolvedValue({
      citations: [
        {
          chunkId: sampleChunk.id,
          documentId: sampleChunk.documentId,
          documentTitle: sampleChunk.documentTitle,
          caseName: null,
          court: sampleChunk.court,
          caseNumber: sampleChunk.caseNumber,
          decisionDate: null,
          pageNumber: 3,
          paragraphNumber: 1,
          excerpt: sampleChunk.text,
          verified: true,
          rank: 1,
        },
      ],
      rejectedIds: [],
      unknownIds: [],
    });

    streamAnswer.mockImplementation(async function* () {
      yield {
        event: 'done',
        data: {
          answer: `Delay may be condoned for sufficient cause [[chunk:${sampleChunk.id}]].`,
          citedChunkIds: [sampleChunk.id],
          insufficientEvidence: false,
          evidenceQuality: 'moderate',
          provider: 'openrouter',
          model: 'test-model',
          usage: { promptTokens: 80, completionTokens: 20, totalTokens: 100 },
        },
      };
    });

    const result = await streamGroundedAnswer({
      userId: 'user-1',
      question: 'What did the court hold about limitation delay?',
      chunks: [sampleChunk],
      scope: 'library',
      usageKind: 'SEARCH',
    });

    expect(verifyCitations).toHaveBeenCalledWith([sampleChunk.id], [sampleChunk], 'user-1');
    expect(result.insufficientEvidence).toBe(false);
    expect(result.content).toContain('[1]');
    expect(result.citations).toHaveLength(1);
  });
});
