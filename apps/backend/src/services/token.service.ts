import jwt, { type SignOptions } from 'jsonwebtoken';
import type { Role } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { randomId, randomToken, sha256 } from '../utils/crypto';
import { UnauthorizedError } from '../utils/errors';
import type { AccessTokenPayload } from '../types/auth';

export interface RefreshContext {
  ip?: string;
  userAgent?: string;
}

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  refreshTokenId: string;
  familyId: string;
  expiresAt: Date;
}

export function signAccessToken(user: { id: string; email: string; role: Role }, familyId: string): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    sid: familyId,
    typ: 'access',
  };
  const options: SignOptions = {
    expiresIn: env.JWT_ACCESS_TTL as SignOptions['expiresIn'],
    issuer: 'lra-backend',
    audience: 'lra-frontend',
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: 'lra-backend',
      audience: 'lra-frontend',
    }) as AccessTokenPayload;
    if (decoded.typ !== 'access' || !decoded.sub) throw new Error('Invalid token type');
    return decoded;
  } catch {
    throw new UnauthorizedError('Access token is invalid or expired');
  }
}

function refreshExpiry(): Date {
  return new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export async function createSession(
  user: { id: string; email: string; role: Role },
  ctx: RefreshContext,
  familyId?: string,
): Promise<IssuedSession> {
  const raw = randomToken(48);
  const family = familyId ?? randomId();
  const expiresAt = refreshExpiry();
  const record = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(raw),
      familyId: family,
      expiresAt,
      ipAddress: ctx.ip?.slice(0, 100),
      userAgent: ctx.userAgent?.slice(0, 300),
    },
  });
  return {
    accessToken: signAccessToken(user, family),
    refreshToken: raw,
    refreshTokenId: record.id,
    familyId: family,
    expiresAt,
  };
}

export async function rotateRefreshToken(
  rawToken: string,
  ctx: RefreshContext,
): Promise<IssuedSession & { userId: string }> {
  const tokenHash = sha256(rawToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!existing) throw new UnauthorizedError('Refresh token is invalid');

  if (existing.revokedAt) {
    // Token reuse detected: revoke the whole session family.
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw new UnauthorizedError('Refresh token has been revoked. Please sign in again.');
  }

  if (existing.expiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError('Refresh token has expired. Please sign in again.');
  }

  if (existing.user.status !== 'ACTIVE' || existing.user.deletedAt) {
    throw new UnauthorizedError('Account is not active');
  }

  const raw = randomToken(48);
  const expiresAt = refreshExpiry();
  const newRecord = await prisma.$transaction(async (tx) => {
    await tx.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    return tx.refreshToken.create({
      data: {
        userId: existing.userId,
        tokenHash: sha256(raw),
        familyId: existing.familyId,
        expiresAt,
        ipAddress: ctx.ip?.slice(0, 100),
        userAgent: ctx.userAgent?.slice(0, 300),
      },
    });
  });

  await prisma.refreshToken.update({
    where: { id: existing.id },
    data: { replacedByTokenId: newRecord.id },
  });

  return {
    userId: existing.userId,
    accessToken: signAccessToken(existing.user, existing.familyId),
    refreshToken: raw,
    refreshTokenId: newRecord.id,
    familyId: existing.familyId,
    expiresAt,
  };
}

export async function revokeRefreshToken(rawToken: string): Promise<void> {
  const tokenHash = sha256(rawToken);
  const existing = await prisma.refreshToken.findUnique({ where: { tokenHash } });
  if (!existing) return;
  await prisma.refreshToken.updateMany({
    where: { familyId: existing.familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeSessionFamily(userId: string, familyId: string): Promise<boolean> {
  const result = await prisma.refreshToken.updateMany({
    where: { userId, familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count > 0;
}

export async function revokeAllSessions(userId: string, exceptFamilyId?: string): Promise<number> {
  const result = await prisma.refreshToken.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
    },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

export async function listSessions(userId: string) {
  const tokens = await prisma.refreshToken.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  const seen = new Set<string>();
  const sessions: Array<{
    id: string;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: Date;
    expiresAt: Date;
    current?: boolean;
  }> = [];
  for (const token of tokens) {
    if (seen.has(token.familyId)) continue;
    seen.add(token.familyId);
    sessions.push({
      id: token.familyId,
      ipAddress: token.ipAddress,
      userAgent: token.userAgent,
      createdAt: token.createdAt,
      expiresAt: token.expiresAt,
    });
  }
  return sessions;
}
