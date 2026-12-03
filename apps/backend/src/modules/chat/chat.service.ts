import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { NotFoundError, ValidationError } from '../../utils/errors';
import { hybridRetrieve, assertOwnedDocuments } from '../../services/retrieval.service';
import { aiClient } from '../../services/aiClient.service';
import { applyVerifiedCitations, verifyCitations } from '../../services/citation.service';
import { assertTokenBudget, logAIUsage } from '../../services/usage.service';
import type { VerifiedCitation } from '../../services/citation.service';

export const NO_EVIDENCE_ANSWER =
  'I could not find supporting passages in your authorised judgments for this question. ' +
  'I will not speculate or invent case details. Try rephrasing, selecting different judgments, ' +
  'or uploading the relevant judgment first.';

export async function getOwnedSession(ownerId: string, sessionId: string) {
  const session = await prisma.chatSession.findFirst({
    where: { id: sessionId, ownerId },
    include: {
      documents: { include: { document: { select: { id: true, title: true, status: true } } } },
    },
  });
  if (!session) throw new NotFoundError('Conversation');
  return session;
}

export async function listSessions(ownerId: string) {
  const sessions = await prisma.chatSession.findMany({
    where: { ownerId },
    include: {
      _count: { select: { messages: true, documents: true } },
      messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { content: true, createdAt: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 100,
  });
  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messageCount: s._count.messages,
    documentCount: s._count.documents,
    lastMessage: s.messages[0] ? s.messages[0].content.slice(0, 160) : null,
  }));
}

export async function createSession(ownerId: string, input: { title?: string; documentIds?: string[] }) {
  if (input.documentIds?.length) {
    await assertOwnedDocuments(ownerId, input.documentIds);
  }
  const session = await prisma.chatSession.create({
    data: {
      ownerId,
      title: input.title?.slice(0, 200) || 'New conversation',
      documents: input.documentIds?.length
        ? { create: input.documentIds.map((documentId) => ({ documentId })) }
        : undefined,
    },
    include: { documents: true },
  });
  return session;
}

export async function updateSession(
  ownerId: string,
  sessionId: string,
  input: { title?: string; documentIds?: string[] },
) {
  await getOwnedSession(ownerId, sessionId);
  if (input.documentIds) {
    if (input.documentIds.length > 0) {
      await assertOwnedDocuments(ownerId, input.documentIds);
    }
    await prisma.chatSessionDocument.deleteMany({ where: { sessionId } });
    if (input.documentIds.length > 0) {
      await prisma.chatSessionDocument.createMany({
        data: input.documentIds.map((documentId) => ({ sessionId, documentId })),
      });
    }
  }
  if (input.title) {
    await prisma.chatSession.update({ where: { id: sessionId }, data: { title: input.title.slice(0, 200) } });
  }
  return getSessionDetail(ownerId, sessionId);
}

export async function deleteSession(ownerId: string, sessionId: string) {
  await getOwnedSession(ownerId, sessionId);
  await prisma.chatSession.delete({ where: { id: sessionId } });
}

export async function getSessionDetail(ownerId: string, sessionId: string) {
  const session = await getOwnedSession(ownerId, sessionId);
  const messages = await prisma.chatMessage.findMany({
    where: { sessionId },
    orderBy: { createdAt: 'asc' },
    include: { citations: { orderBy: { rank: 'asc' } } },
  });
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    documents: session.documents.map((d) => d.document),
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      status: m.status,
      provider: m.provider,
      model: m.model,
      latencyMs: m.latencyMs,
      error: m.error,
      createdAt: m.createdAt,
      citations: m.citations.map((c) => ({
        id: c.id,
        chunkId: c.chunkId,
        documentId: c.documentId,
        pageNumber: c.pageNumber,
        paragraphNumber: c.paragraphNumber,
        excerpt: c.excerpt,
        verified: c.verified,
        rank: c.rank,
      })),
    })),
  };
}

export async function conversationContext(sessionId: string, limit = 8) {
  const messages = await prisma.chatMessage.findMany({
    where: { sessionId, status: 'COMPLETE', role: { in: ['USER', 'ASSISTANT'] } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { role: true, content: true },
  });
  return messages
    .reverse()
    .map((m) => ({
      role: (m.role === 'USER' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.content.slice(0, 1500),
    }));
}

export interface StreamTurnResult {
  messageId: string;
  content: string;
  citations: VerifiedCitation[];
  insufficientEvidence: boolean;
  provider: string;
  model: string;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  retrieval: {
    denseUsed: boolean;
    keywordUsed: boolean;
    phraseUsed: boolean;
    notes: string[];
    used: number;
  };
  rejectedCitationCount: number;
}

/**
 * Runs one assistant turn and invokes callbacks for progress. The answer is
 * only persisted after citations have been verified against the database.
 */
export async function runChatTurn(input: {
  userId: string;
  sessionId: string;
  question: string;
  documentIds: string[];
  onToken?: (text: string) => void;
}): Promise<StreamTurnResult> {
  await assertTokenBudget(input.userId);

  const conversation = await conversationContext(input.sessionId);

  const retrieval = await hybridRetrieve({
    userId: input.userId,
    query: input.question,
    documentIds: input.documentIds.length > 0 ? input.documentIds : undefined,
    limit: env.AI_MAX_CONTEXT_CHUNKS,
  });
  const chunks = retrieval.chunks;

  const assistantMessage = await prisma.chatMessage.create({
    data: { sessionId: input.sessionId, role: 'ASSISTANT', content: '', status: 'STREAMING' },
  });

  if (chunks.length === 0) {
    await prisma.chatMessage.update({
      where: { id: assistantMessage.id },
      data: { content: NO_EVIDENCE_ANSWER, status: 'COMPLETE', provider: 'none', model: 'none' },
    });
    return {
      messageId: assistantMessage.id,
      content: NO_EVIDENCE_ANSWER,
      citations: [],
      insufficientEvidence: true,
      provider: 'none',
      model: 'none',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      retrieval: {
        denseUsed: retrieval.denseUsed,
        keywordUsed: retrieval.keywordUsed,
        phraseUsed: retrieval.phraseUsed,
        notes: retrieval.notes,
        used: 0,
      },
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
      chunks,
      conversation,
      mode: input.documentIds.length > 1 ? 'multi' : input.documentIds.length === 1 ? 'document' : 'library',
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
    await prisma.chatMessage.update({
      where: { id: assistantMessage.id },
      data: {
        content: fullText.slice(0, 20000),
        status: 'FAILED',
        error: err instanceof Error ? err.message.slice(0, 1000) : 'Generation failed',
      },
    });
    await logAIUsage({
      userId: input.userId,
      kind: 'CHAT',
      provider,
      model,
      latencyMs: Date.now() - startedAt,
      success: false,
      error: err instanceof Error ? err.message : 'Generation failed',
    });
    throw err;
  }

  const verification = await verifyCitations(citedChunkIds, chunks, input.userId);
  const { content, citations } = applyVerifiedCitations(fullText, verification.citations);
  const finalContent = content || NO_EVIDENCE_ANSWER;
  const noCitations = citations.length === 0;

  await prisma.$transaction(async (tx) => {
    await tx.chatMessage.update({
      where: { id: assistantMessage.id },
      data: {
        content: finalContent,
        status: 'COMPLETE',
        provider,
        model,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        latencyMs: Date.now() - startedAt,
        error: null,
      },
    });
    if (citations.length > 0) {
      await tx.messageCitation.createMany({
        data: citations.map((c) => ({
          messageId: assistantMessage.id,
          chunkId: c.chunkId,
          documentId: c.documentId,
          pageNumber: c.pageNumber,
          paragraphNumber: c.paragraphNumber,
          excerpt: c.excerpt.slice(0, 2000),
          verified: true,
          rank: c.rank,
        })),
      });
    }
    await tx.chatSession.update({ where: { id: input.sessionId }, data: { updatedAt: new Date() } });
  });

  await logAIUsage({
    userId: input.userId,
    kind: 'CHAT',
    provider,
    model,
    usage,
    latencyMs: Date.now() - startedAt,
    success: true,
  });

  return {
    messageId: assistantMessage.id,
    content: finalContent,
    citations,
    insufficientEvidence: insufficient || noCitations,
    provider,
    model,
    usage,
    retrieval: {
      denseUsed: retrieval.denseUsed,
      keywordUsed: retrieval.keywordUsed,
      phraseUsed: retrieval.phraseUsed,
      notes: retrieval.notes,
      used: chunks.length,
    },
    rejectedCitationCount: verification.rejectedIds.length,
  };
}

export function validateQuestion(question: string) {
  const trimmed = question.trim();
  if (trimmed.length < 3) throw new ValidationError('Ask a question with at least 3 characters');
  if (trimmed.length > 4000) throw new ValidationError('Question is too long (maximum 4000 characters)');
  return trimmed;
}
