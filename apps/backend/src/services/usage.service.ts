import type { AIUsageKind } from '@prisma/client';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import { logger } from '../config/logger';
import type { AIUsage } from './ai.types';

export async function assertTokenBudget(userId: string): Promise<void> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const aggregate = await prisma.aIUsageLog.aggregate({
    where: { userId, createdAt: { gte: start } },
    _sum: { totalTokens: true },
  });
  const used = aggregate._sum.totalTokens ?? 0;
  if (used >= env.AI_DAILY_TOKEN_LIMIT) {
    throw new AppError(
      `Daily AI token limit reached (${used.toLocaleString()} of ${env.AI_DAILY_TOKEN_LIMIT.toLocaleString()} tokens). It resets at midnight UTC, or an administrator can raise the limit.`,
      429,
      'AI_TOKEN_LIMIT_REACHED',
      { used, limit: env.AI_DAILY_TOKEN_LIMIT },
    );
  }
}

export async function logAIUsage(input: {
  userId?: string | null;
  documentId?: string | null;
  kind: AIUsageKind;
  provider: string;
  model: string;
  usage?: AIUsage;
  latencyMs?: number;
  success?: boolean;
  error?: string;
}): Promise<void> {
  try {
    await prisma.aIUsageLog.create({
      data: {
        userId: input.userId ?? null,
        documentId: input.documentId ?? null,
        kind: input.kind,
        provider: input.provider.slice(0, 80),
        model: (input.model || 'unknown').slice(0, 160),
        promptTokens: input.usage?.promptTokens ?? 0,
        completionTokens: input.usage?.completionTokens ?? 0,
        totalTokens: input.usage?.totalTokens ?? 0,
        latencyMs: input.latencyMs ?? 0,
        success: input.success ?? true,
        error: input.error?.slice(0, 1000),
      },
    });
  } catch (err) {
    logger.warn({ err }, 'Failed to record AI usage');
  }
}

export async function usageToday(userId: string) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const [aggregate, calls] = await Promise.all([
    prisma.aIUsageLog.aggregate({
      where: { userId, createdAt: { gte: start } },
      _sum: { totalTokens: true },
    }),
    prisma.aIUsageLog.count({ where: { userId, createdAt: { gte: start }, success: true } }),
  ]);
  return {
    tokensUsed: aggregate._sum.totalTokens ?? 0,
    tokenLimit: env.AI_DAILY_TOKEN_LIMIT,
    calls,
  };
}
