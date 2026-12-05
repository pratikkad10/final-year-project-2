import { aiClient } from './aiClient.service';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { assertTokenBudget, logAIUsage } from './usage.service';
import {
  enrichContextNeighbors,
  hybridRetrieve,
  isScopedOverviewQuestion,
  type RetrievalFilters,
  type RetrievalMode,
  type RetrievedChunk,
} from './retrieval.service';
import {
  applyVerifiedCitations,
  inferSupportingChunkIds,
  sanitizeReadableResponse,
  verifyCitations,
  type VerifiedCitation,
} from './citation.service';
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

export const NO_EVIDENCE_ANSWER =
  'I cannot answer this because no relevant passages were found in your uploaded judgments. This assistant only answers questions grounded in your legal judgment library.';

export interface StreamGroundedResult {
  content: string;
  citations: VerifiedCitation[];
  insufficientEvidence: boolean;
  evidenceQuality: 'strong' | 'moderate' | 'weak' | 'insufficient';
  provider: string;
  model: string;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  rejectedCitationCount: number;
}

/**
 * Streams a grounded RAG answer from pre-retrieved chunks, verifies citations
 * against PostgreSQL, and suppresses citation attribution on refusals.
 */
export async function streamGroundedAnswer(input: {
  userId: string;
  question: string;
  chunks: RetrievedChunk[];
  conversation?: Array<{ role: 'user' | 'assistant'; content: string }>;
  scope: 'document' | 'multi' | 'library';
  usageKind: 'CHAT' | 'SEARCH';
  onToken?: (text: string) => void;
}): Promise<StreamGroundedResult> {
  if (input.chunks.length === 0) {
    return {
      content: NO_EVIDENCE_ANSWER,
      citations: [],
      insufficientEvidence: true,
      evidenceQuality: 'insufficient',
      provider: 'none',
      model: 'none',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      rejectedCitationCount: 0,
    };
  }

  const startedAt = Date.now();
  let fullText = '';
  let usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let provider = 'unknown';
  let model = 'unknown';
  let citedChunkIds: string[] = [];
  let insufficient = false;
  let evidenceQuality: 'strong' | 'moderate' | 'weak' | 'insufficient' = 'moderate';

  try {
    for await (const event of aiClient.streamAnswer({
      question: input.question,
      chunks: input.chunks,
      conversation: input.conversation ?? [],
      mode: input.scope,
    })) {
      if (event.event === 'token') {
        const text = String(event.data.text ?? '');
        fullText += text;
        input.onToken?.(text);
      } else if (event.event === 'done') {
        provider = String(event.data.provider ?? 'unknown');
        model = String(event.data.model ?? 'unknown');
        usage = (event.data.usage as typeof usage) ?? usage;
        citedChunkIds = (event.data.citedChunkIds as string[]) ?? [];
        insufficient = Boolean(event.data.insufficientEvidence);
        evidenceQuality =
          (event.data.evidenceQuality as typeof evidenceQuality | undefined) ?? 'moderate';
        if (typeof event.data.answer === 'string' && event.data.answer.length > 0) {
          fullText = event.data.answer;
        }
      } else if (event.event === 'error') {
        throw new Error(String(event.data.message ?? 'AI streaming failed'));
      }
    }
  } catch (err) {
    await logAIUsage({
      userId: input.userId,
      kind: input.usageKind,
      provider,
      model,
      latencyMs: Date.now() - startedAt,
      success: false,
      error: err instanceof Error ? err.message : 'Generation failed',
    });
    throw err;
  }

  const candidateIds = insufficient
    ? []
    : citedChunkIds.length > 0
      ? citedChunkIds
      : inferSupportingChunkIds(fullText, input.chunks, 5);
  const verification =
    candidateIds.length > 0
      ? await verifyCitations(candidateIds, input.chunks, input.userId)
      : { citations: [], rejectedIds: [], unknownIds: [] };
  const { content, citations } = applyVerifiedCitations(fullText, verification.citations);
  const finalContent = sanitizeReadableResponse(content) || NO_EVIDENCE_ANSWER;
  const finalInsufficient = insufficient || finalContent === NO_EVIDENCE_ANSWER;

  await logAIUsage({
    userId: input.userId,
    kind: input.usageKind,
    provider,
    model,
    usage,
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
    content: finalContent,
    citations,
    insufficientEvidence: finalInsufficient,
    evidenceQuality: finalInsufficient ? 'insufficient' : citations.length > 0 ? evidenceQuality : 'weak',
    provider,
    model,
    usage,
    rejectedCitationCount: verification.rejectedIds.length,
  };
}

export async function askQuestion(input: AskInput): Promise<AskResult> {
  await assertTokenBudget(input.userId);

  const retrieval = await hybridRetrieve({
    userId: input.userId,
    query: input.question,
    documentIds: input.documentIds,
    filters: input.filters,
    mode: input.mode ?? 'hybrid',
    limit: env.AI_MAX_CONTEXT_CHUNKS,
    allowBroadDocumentSampling:
      Boolean(input.documentIds?.length) && isScopedOverviewQuestion(input.question),
  });

  const chunks = (
    await enrichContextNeighbors(input.userId, retrieval.chunks, env.AI_MAX_CONTEXT_CHUNKS)
  ).slice(0, env.AI_MAX_CONTEXT_CHUNKS);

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

  const candidateIds = result.insufficientEvidence
    ? []
    : result.citedChunkIds.length > 0
      ? result.citedChunkIds
      : inferSupportingChunkIds(result.answer, chunks, 5);
  const verification =
    candidateIds.length > 0
      ? await verifyCitations(candidateIds, chunks, input.userId)
      : { citations: [], rejectedIds: [], unknownIds: [] };
  const { content, citations } = applyVerifiedCitations(result.answer, verification.citations);
  const cleanContent = sanitizeReadableResponse(content) || NO_EVIDENCE_ANSWER;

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

  const insufficient = result.insufficientEvidence || cleanContent === NO_EVIDENCE_ANSWER;

  return {
    answer: cleanContent,
    citations,
    insufficientEvidence: insufficient,
    evidenceQuality: insufficient ? 'insufficient' : citations.length > 0 ? result.evidenceQuality : 'weak',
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

export function assertAIResultGrounded(_citations: VerifiedCitation[], answer: string): void {
  if (!answer.trim()) {
    throw new AppError('The assistant returned an empty answer.', 502, 'UNVERIFIABLE_ANSWER');
  }
}
