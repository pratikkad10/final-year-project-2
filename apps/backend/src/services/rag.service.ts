import { aiClient } from './aiClient.service';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { assertTokenBudget, logAIUsage } from './usage.service';
import {
  enrichContextNeighbors,
  hybridRetrieve,
  needsBroadScopedCoverage,
  retrieveBalancedScopedChunks,
  type RetrievalFilters,
  type RetrievalMode,
  type RetrievalResult,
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

/**
 * Retrieves grounded chunks for a question, balancing passages evenly across
 * all selected judgments when multiple documents are scoped.
 */
export async function retrieveForQuestion(input: {
  userId: string;
  question: string;
  searchQuery?: string;
  documentIds?: string[];
  filters?: RetrievalFilters;
  mode?: RetrievalMode;
}): Promise<{ retrieval: RetrievalResult; chunks: RetrievedChunk[] }> {
  const docIds = input.documentIds?.length ? input.documentIds : undefined;
  const docCount = docIds?.length ?? 0;
  const broadScoped = docCount > 0 && needsBroadScopedCoverage(input.question);
  const targetLimit =
    docCount > 1
      ? Math.max(env.AI_MAX_CONTEXT_CHUNKS, Math.min(20, Math.max(16, docCount * 5)))
      : env.AI_MAX_CONTEXT_CHUNKS;
  const queryText = (input.searchQuery ?? input.question).trim();

  if (docCount > 1 && broadScoped && docIds) {
    const retrieval = await retrieveBalancedScopedChunks({
      userId: input.userId,
      query: queryText,
      documentIds: docIds,
      limit: targetLimit,
    });
    return { retrieval, chunks: retrieval.chunks };
  }

  const retrieval = await hybridRetrieve({
    userId: input.userId,
    query: queryText,
    documentIds: docIds,
    filters: input.filters,
    mode: input.mode ?? 'hybrid',
    limit: targetLimit,
    allowBroadDocumentSampling: docCount === 1 && broadScoped,
  });

  const chunks = (
    await enrichContextNeighbors(input.userId, retrieval.chunks, targetLimit)
  ).slice(0, targetLimit);
  return { retrieval, chunks };
}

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
  citationUserId?: string;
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
      ? await verifyCitations(candidateIds, input.chunks, input.citationUserId ?? input.userId)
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

  const { retrieval, chunks } = await retrieveForQuestion({
    userId: input.userId,
    question: input.question,
    documentIds: input.documentIds,
    filters: input.filters,
    mode: input.mode ?? 'hybrid',
  });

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
