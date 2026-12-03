import { aiClient } from './aiClient.service';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { assertTokenBudget, logAIUsage } from './usage.service';
import { hybridRetrieve, type RetrievalFilters, type RetrievalMode } from './retrieval.service';
import { applyVerifiedCitations, verifyCitations, type VerifiedCitation } from './citation.service';
import { AppError } from '../utils/errors';

export interface AskInput {
  userId: string;
  question: string;
  documentIds?: string[];
  filters?: RetrievalFilters;
  mode?: RetrievalMode;
  conversation?: Array<{ role: 'user' | 'assistant'; content: string }>;
  scope: 'document' | 'multi' | 'library';
}

export interface AskResult {
  answer: string;
  citations: VerifiedCitation[];
  insufficientEvidence: boolean;
  evidenceQuality: 'strong' | 'moderate' | 'weak' | 'insufficient';
  provider: string;
  model: string;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  retrieval: {
    mode: RetrievalMode;
    denseUsed: boolean;
    keywordUsed: boolean;
    phraseUsed: boolean;
    candidates: number;
    used: number;
    notes: string[];
  };
  rejectedCitationCount: number;
}

const NO_EVIDENCE_ANSWER =
  'I could not find supporting passages in your authorised judgments for this question. ' +
  'I will not speculate or invent case details. Try rephrasing the question, selecting different judgments, ' +
  'or uploading the relevant judgment first.';

export async function askQuestion(input: AskInput): Promise<AskResult> {
  await assertTokenBudget(input.userId);

  const retrieval = await hybridRetrieve({
    userId: input.userId,
    query: input.question,
    documentIds: input.documentIds,
    filters: input.filters,
    mode: input.mode ?? 'hybrid',
    limit: env.AI_MAX_CONTEXT_CHUNKS,
  });

  const chunks = retrieval.chunks.slice(0, env.AI_MAX_CONTEXT_CHUNKS);

  if (chunks.length === 0) {
    return {
      answer: NO_EVIDENCE_ANSWER,
      citations: [],
      insufficientEvidence: true,
      evidenceQuality: 'insufficient',
      provider: 'none',
      model: 'none',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      retrieval: {
        mode: retrieval.mode,
        denseUsed: retrieval.denseUsed,
        keywordUsed: retrieval.keywordUsed,
        phraseUsed: retrieval.phraseUsed,
        candidates: 0,
        used: 0,
        notes: retrieval.notes,
      },
      rejectedCitationCount: 0,
    };
  }

  const startedAt = Date.now();
  let result;
  try {
    result = await aiClient.answer({
      question: input.question,
      chunks,
      conversation: input.conversation ?? [],
      mode: input.scope,
    });
  } catch (err) {
    await logAIUsage({
      userId: input.userId,
      kind: 'CHAT',
      provider: 'unavailable',
      model: 'none',
      latencyMs: Date.now() - startedAt,
      success: false,
      error: err instanceof Error ? err.message : 'AI request failed',
    });
    throw err;
  }

  const verification = await verifyCitations(result.citedChunkIds, chunks, input.userId);
  const { content, citations } = applyVerifiedCitations(result.answer, verification.citations);

  await logAIUsage({
    userId: input.userId,
    kind: 'CHAT',
    provider: result.provider,
    model: result.model,
    usage: result.usage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  if (verification.rejectedIds.length > 0) {
    logger.warn(
      { rejected: verification.rejectedIds.length, userId: input.userId },
      'Model supplied citation ids that could not be verified',
    );
  }

  return {
    answer: content || NO_EVIDENCE_ANSWER,
    citations,
    insufficientEvidence: result.insufficientEvidence || citations.length === 0,
    evidenceQuality: citations.length === 0 ? 'insufficient' : result.evidenceQuality,
    provider: result.provider,
    model: result.model,
    usage: result.usage,
    retrieval: {
      mode: retrieval.mode,
      denseUsed: retrieval.denseUsed,
      keywordUsed: retrieval.keywordUsed,
      phraseUsed: retrieval.phraseUsed,
      candidates: retrieval.chunks.length,
      used: chunks.length,
      notes: retrieval.notes,
    },
    rejectedCitationCount: verification.rejectedIds.length,
  };
}

export function assertAIResultGrounded(citations: VerifiedCitation[], answer: string): void {
  if (citations.length === 0 && !/could not find|insufficient|no supporting/i.test(answer)) {
    throw new AppError(
      'The generated answer could not be verified against source passages, so it was withheld.',
      502,
      'UNVERIFIABLE_ANSWER',
    );
  }
}
