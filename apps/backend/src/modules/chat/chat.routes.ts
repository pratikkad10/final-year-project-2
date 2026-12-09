import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, currentUser, requireVerified } from '../../middleware/auth';
import { aiLimiter } from '../../middleware/rateLimit';
import { getOwnedSession, createSession, deleteSession, getSessionDetail, listSessions, runChatTurn, updateSession, validateQuestion } from './chat.service';
import { auditFromRequest } from '../../services/audit.service';

export const chatRouter = Router();
chatRouter.use(authenticate, requireVerified);

const createSessionSchema = z.object({
  title: z.string().trim().max(200).optional(),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
  projectId: z.string().uuid().optional(),
});

const updateSessionSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
});

const messageSchema = z.object({
  question: z.string().trim().min(3).max(4000),
});

chatRouter.get(
  '/sessions',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json({ items: await listSessions(user.id) });
  }),
);

chatRouter.post(
  '/sessions',
  validate(createSessionSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const session = await createSession(user.id, req.body);
    await auditFromRequest(req, 'chat.session_created', 'ChatSession', session.id);
    res.status(201).json({
      id: session.id,
      title: session.title,
      projectId: session.projectId,
      documentIds: session.documents.map((d) => d.documentId),
      createdAt: session.createdAt,
    });
  }),
);

chatRouter.get(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getSessionDetail(user.id, req.params.id));
  }),
);

chatRouter.patch(
  '/sessions/:id',
  validate(updateSessionSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await updateSession(user.id, req.params.id, req.body));
  }),
);

chatRouter.delete(
  '/sessions/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    await deleteSession(user.id, req.params.id);
    await auditFromRequest(req, 'chat.session_deleted', 'ChatSession', req.params.id);
    res.status(204).end();
  }),
);

/**
 * Streams an assistant answer over Server-Sent Events. Events:
 *  - start  { userMessageId, assistantMessageId }
 *  - token  { text }
 *  - done   { messageId, content, citations, insufficientEvidence, usage, retrieval }
 *  - error  { message }
 */
chatRouter.post(
  '/sessions/:id/messages',
  aiLimiter,
  validate(messageSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const session = await getOwnedSession(user.id, req.params.id, 'EDITOR');
    const question = validateQuestion(req.body.question);

    const userMessage = await prisma.chatMessage.create({
      data: { sessionId: session.id, role: 'USER', content: question, status: 'COMPLETE' },
    });

    const isFirst = (await prisma.chatMessage.count({ where: { sessionId: session.id, role: 'USER' } })) === 1;
    if (isFirst) {
      await prisma.chatSession.update({
        where: { id: session.id },
        data: { title: question.slice(0, 90) },
      });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    try {
      send('start', { userMessageId: userMessage.id });
      const result = await runChatTurn({
        userId: user.id,
        docOwnerId: session.project?.ownerId ?? session.ownerId,
        sessionId: session.id,
        question,
        documentIds: session.documents.map((d) => d.documentId),
        onToken: (text) => {
          if (!closed) send('token', { text });
        },
      });
      send('done', {
        messageId: result.messageId,
        content: result.content,
        citations: result.citations,
        insufficientEvidence: result.insufficientEvidence,
        retrieval: result.retrieval,
        rejectedCitationCount: result.rejectedCitationCount,
      });
      await auditFromRequest(req, 'chat.question_answered', 'ChatSession', session.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The assistant could not answer this question';
      send('error', { message });
    } finally {
      res.end();
    }
  }),
);

chatRouter.post(
  '/sessions/:id/retry',
  aiLimiter,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const session = await getOwnedSession(user.id, req.params.id, 'EDITOR');
    const lastUserMessage = await prisma.chatMessage.findFirst({
      where: { sessionId: session.id, role: 'USER' },
      orderBy: { createdAt: 'desc' },
    });
    if (!lastUserMessage) {
      res.status(400).json({ error: { code: 'NO_QUESTION', message: 'There is no question to retry' } });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await runChatTurn({
        userId: user.id,
        docOwnerId: session.project?.ownerId ?? session.ownerId,
        sessionId: session.id,
        question: lastUserMessage.content,
        documentIds: session.documents.map((d) => d.documentId),
        onToken: (text) => send('token', { text }),
      });
      send('done', {
        messageId: result.messageId,
        content: result.content,
        citations: result.citations,
        insufficientEvidence: result.insufficientEvidence,
        retrieval: result.retrieval,
        retry: true,
      });
    } catch (err) {
      send('error', { message: err instanceof Error ? err.message : 'Retry failed' });
    } finally {
      res.end();
    }
  }),
);
