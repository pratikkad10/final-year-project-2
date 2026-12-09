import { prisma } from '../../config/prisma';
import { NotFoundError, ValidationError } from '../../utils/errors';
import {
  assertOwnedLibraryDocuments,
  isScopedComparisonQuestion,
  needsBroadScopedCoverage,
} from '../../services/retrieval.service';
import { aiClient } from '../../services/aiClient.service';
import {
  applyVerifiedCitations,
  extractUuidCandidates,
  sanitizeReadableResponse,
  verifyStoredChunkIds,
} from '../../services/citation.service';
import {
  NO_EVIDENCE_ANSWER,
  retrieveForQuestion,
  streamGroundedAnswer,
} from '../../services/rag.service';
import { assertTokenBudget } from '../../services/usage.service';
import type { VerifiedCitation } from '../../services/citation.service';
import { assertProjectAccess, type ProjectEffectiveRole } from '../research/share.service';

export { NO_EVIDENCE_ANSWER };

/** Returns true when a follow-up question relies on earlier conversation context. */
export function needsContextualRewrite(question: string, scopedDocCount = 0): boolean {
  if (isScopedComparisonQuestion(question)) return false;
  if (scopedDocCount > 0 && needsBroadScopedCoverage(question)) return false;
  const words = question.trim().split(/\s+/);
  if (words.length <= 7) return true;
  return /\b(it|its|this|that|these|those|they|their|them|he|she|his|her|said|same|above|earlier|previous|former|latter|therein|thereof|the case|the judgment|the order|the court)\b/i.test(
    question,
  );
}

export async function getOwnedSession(
  userId: string,
  sessionId: string,
  minProjectRole: ProjectEffectiveRole = 'VIEWER',
) {
  const session = await prisma.chatSession.findUnique({
    where: { id: sessionId },
    include: {
      project: { select: { id: true, name: true, ownerId: true } },
      documents: { include: { document: { select: { id: true, title: true, status: true, ownerId: true } } } },
    },
  });
  if (!session) throw new NotFoundError('Conversation');

  if (session.ownerId !== userId) {
    if (!session.projectId) throw new NotFoundError('Conversation');
    await assertProjectAccess(userId, session.projectId, minProjectRole);
  } else if (session.projectId) {
    await assertProjectAccess(userId, session.projectId, minProjectRole);
  }
  return session;
}

export async function listSessions(ownerId: string) {
  const sessions = await prisma.chatSession.findMany({
    where: { ownerId },
    include: {
      project: { select: { id: true, name: true } },
      _count: { select: { messages: true, documents: true } },
      messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { content: true, createdAt: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 100,
  });
  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    projectId: s.projectId,
    projectName: s.project?.name ?? null,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messageCount: s._count.messages,
    documentCount: s._count.documents,
    lastMessage: s.messages[0] ? sanitizeReadableResponse(s.messages[0].content).slice(0, 160) : null,
  }));
}

export async function createSession(
  ownerId: string,
  input: { title?: string; documentIds?: string[]; projectId?: string },
) {
  let resolvedDocIds = input.documentIds ?? [];
  if (input.projectId) {
    await assertProjectAccess(ownerId, input.projectId, 'EDITOR');
    const projectLinks = await prisma.researchProjectDocument.findMany({
      where: { projectId: input.projectId },
      include: { document: { select: { id: true, status: true, processedAt: true, deletedAt: true } } },
    });
    const projectDocSet = new Set(
      projectLinks
        .filter((l) => !l.document.deletedAt && (l.document.status === 'PROCESSED' || Boolean(l.document.processedAt)))
        .map((l) => l.documentId),
    );
    if (resolvedDocIds.length === 0) {
      resolvedDocIds = Array.from(projectDocSet).slice(0, 50);
    } else {
      const outsideProjectIds = resolvedDocIds.filter((id) => !projectDocSet.has(id));
      if (outsideProjectIds.length > 0) {
        await assertOwnedLibraryDocuments(ownerId, outsideProjectIds);
      }
    }
  } else if (resolvedDocIds.length > 0) {
    await assertOwnedLibraryDocuments(ownerId, resolvedDocIds);
  }

  const session = await prisma.chatSession.create({
    data: {
      ownerId,
      projectId: input.projectId ?? null,
      title: input.title?.slice(0, 200) || 'New conversation',
      documents: resolvedDocIds.length
        ? { create: resolvedDocIds.map((documentId) => ({ documentId })) }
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
  const session = await getOwnedSession(ownerId, sessionId, 'EDITOR');
  if (input.documentIds) {
    if (input.documentIds.length > 0) {
      if (session.projectId) {
        const projectLinks = await prisma.researchProjectDocument.findMany({
          where: { projectId: session.projectId },
          select: { documentId: true },
        });
        const projectDocSet = new Set(projectLinks.map((l) => l.documentId));
        const outsideIds = input.documentIds.filter((id) => !projectDocSet.has(id));
        if (outsideIds.length > 0) {
          await assertOwnedLibraryDocuments(ownerId, outsideIds);
        }
      } else {
        await assertOwnedLibraryDocuments(ownerId, input.documentIds);
      }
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
  const session = await getOwnedSession(ownerId, sessionId, 'EDITOR');
  if (session.ownerId !== ownerId) {
    await assertProjectAccess(ownerId, session.projectId ?? '', 'OWNER');
  }
  await prisma.chatSession.delete({ where: { id: sessionId } });
}

export async function getSessionDetail(ownerId: string, sessionId: string) {
  const session = await getOwnedSession(ownerId, sessionId, 'VIEWER');
  const retrievalOwnerId = session.project?.ownerId ?? ownerId;
  const messages = await prisma.chatMessage.findMany({
    where: { sessionId },
    orderBy: { createdAt: 'asc' },
    include: { citations: { orderBy: { rank: 'asc' } } },
  });

  const citedDocIds = Array.from(
    new Set(messages.flatMap((m) => m.citations.map((c) => c.documentId))),
  );
  const citedDocs =
    citedDocIds.length > 0
      ? await prisma.document.findMany({
          where: {
            id: { in: citedDocIds },
            deletedAt: null,
            ...(session.projectId ? {} : { ownerId }),
          },
          select: {
            id: true,
            title: true,
            metadata: { select: { court: true, caseNumber: true, decisionDate: true } },
          },
        })
      : [];
  const docMetaMap = new Map(citedDocs.map((d) => [d.id, d]));

  const hydratedMessages = await Promise.all(
    messages.map(async (m) => {
      if (m.role !== 'ASSISTANT') {
        return {
          id: m.id,
          role: m.role,
          content: m.content,
          status: m.status,
          latencyMs: m.latencyMs,
          error: m.error,
          createdAt: m.createdAt,
          citations: [],
        };
      }

      if (m.citations.length > 0) {
        return {
          id: m.id,
          role: m.role,
          content: sanitizeReadableResponse(m.content),
          status: m.status,
          latencyMs: m.latencyMs,
          error: m.error,
          createdAt: m.createdAt,
          citations: m.citations.map((c) => {
            const doc = docMetaMap.get(c.documentId);
            return {
              id: c.id,
              chunkId: c.chunkId,
              documentId: c.documentId,
              documentTitle: doc?.title,
              court: doc?.metadata?.court ?? null,
              caseNumber: doc?.metadata?.caseNumber ?? null,
              decisionDate: doc?.metadata?.decisionDate ? doc.metadata.decisionDate.toISOString() : null,
              pageNumber: c.pageNumber,
              paragraphNumber: c.paragraphNumber,
              excerpt: c.excerpt,
              verified: c.verified,
              rank: c.rank,
            };
          }),
        };
      }

      // Recover verified citations if a stored response kept inline chunk UUIDs without persisted rows.
      const uuidCandidates = extractUuidCandidates(m.content);
      const recovered = uuidCandidates.length > 0 ? await verifyStoredChunkIds(uuidCandidates, retrievalOwnerId) : [];
      const formatted = applyVerifiedCitations(m.content, recovered);
      return {
        id: m.id,
        role: m.role,
        content: sanitizeReadableResponse(formatted.content),
        status: m.status,
        latencyMs: m.latencyMs,
        error: m.error,
        createdAt: m.createdAt,
        citations: formatted.citations.map((c) => ({
          id: c.chunkId,
          chunkId: c.chunkId,
          documentId: c.documentId,
          pageNumber: c.pageNumber,
          paragraphNumber: c.paragraphNumber,
          excerpt: c.excerpt,
          verified: c.verified,
          rank: c.rank,
        })),
      };
    }),
  );

  return {
    id: session.id,
    title: session.title,
    projectId: session.projectId,
    projectName: session.project?.name ?? null,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    documents: session.documents.map((d) => ({ id: d.document.id, title: d.document.title, status: d.document.status })),
    messages: hydratedMessages,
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
  docOwnerId?: string;
  sessionId: string;
  question: string;
  documentIds: string[];
  onToken?: (text: string) => void;
}): Promise<StreamTurnResult> {
  await assertTokenBudget(input.userId);
  const docOwnerId = input.docOwnerId ?? input.userId;

  const conversation = await conversationContext(input.sessionId);

  let searchQuery = input.question;
  if (conversation.length > 0 && needsContextualRewrite(input.question, input.documentIds.length)) {
    try {
      const rewritten = await aiClient.rewriteQuery({ question: input.question, conversation });
      if (rewritten.rewrittenQuery.trim().length >= 3) {
        searchQuery = rewritten.rewrittenQuery.trim();
      }
    } catch {
      // Fall back to the raw question if query rewriting is unavailable or rate-limited.
    }
  }

  const { retrieval, chunks } = await retrieveForQuestion({
    userId: docOwnerId,
    question: input.question,
    searchQuery,
    documentIds: input.documentIds,
  });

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
  let streamResult;
  try {
    streamResult = await streamGroundedAnswer({
      userId: input.userId,
      citationUserId: docOwnerId,
      question: input.question,
      chunks,
      conversation,
      scope: input.documentIds.length > 1 ? 'multi' : input.documentIds.length === 1 ? 'document' : 'library',
      usageKind: 'CHAT',
      onToken: input.onToken,
    });
  } catch (err) {
    await prisma.chatMessage.update({
      where: { id: assistantMessage.id },
      data: {
        content: '',
        status: 'FAILED',
        error: err instanceof Error ? err.message.slice(0, 1000) : 'Generation failed',
      },
    });
    throw err;
  }

  const {
    content: finalContent,
    citations,
    insufficientEvidence: insufficient,
    provider,
    model,
    usage,
    rejectedCitationCount,
  } = streamResult;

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

  return {
    messageId: assistantMessage.id,
    content: finalContent,
    citations,
    insufficientEvidence: insufficient,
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
    rejectedCitationCount,
  };
}

export function validateQuestion(question: string) {
  const trimmed = question.trim();
  if (trimmed.length < 3) throw new ValidationError('Ask a question with at least 3 characters');
  if (trimmed.length > 4000) throw new ValidationError('Question is too long (maximum 4000 characters)');
  return trimmed;
}
