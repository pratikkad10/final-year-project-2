import bcrypt from 'bcryptjs';
import type { Request } from 'express';
import type { User } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { randomToken, sha256 } from '../../utils/crypto';
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from '../../utils/errors';
import { permissionsForRole } from '../../types/auth';
import {
  createSession,
  revokeAllSessions,
  revokeRefreshToken,
  rotateRefreshToken,
  type IssuedSession,
} from '../../services/token.service';
import { sendPasswordResetEmail, sendVerificationEmail } from '../../services/email.service';
import { recordAudit } from '../../services/audit.service';
import { createTwoFactorChallenge, verifyTwoFactorChallenge } from './twoFactor.service';
import type { RegisterInput } from './auth.schema';

const BCRYPT_ROUNDS = 12;
// A real bcrypt hash used to keep login timing identical for unknown emails.
const DUMMY_HASH = '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv';

type PublicUserSource = Pick<
  User,
  | 'id'
  | 'email'
  | 'fullName'
  | 'role'
  | 'status'
  | 'avatarUrl'
  | 'emailVerifiedAt'
  | 'createdAt'
  | 'twoFactorEnabled'
  | 'passwordHash'
>;

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  role: PublicUserSource['role'];
  status: PublicUserSource['status'];
  avatarUrl: string | null;
  emailVerified: boolean;
  emailVerifiedAt: Date | null;
  createdAt: Date;
  twoFactorEnabled: boolean;
  hasPassword: boolean;
  oauthProviders: string[];
  permissions: string[];
}

function publicUser(user: PublicUserSource, oauthProviders: string[] = []): PublicUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    status: user.status,
    avatarUrl: user.avatarUrl,
    emailVerified: Boolean(user.emailVerifiedAt),
    emailVerifiedAt: user.emailVerifiedAt,
    createdAt: user.createdAt,
    twoFactorEnabled: user.twoFactorEnabled,
    hasPassword: Boolean(user.passwordHash),
    oauthProviders,
    permissions: permissionsForRole(user.role),
  };
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  devVerificationToken?: string;
  verificationEmailDelivered?: boolean;
}

export type LoginResult =
  | ({ twoFactorRequired: false; session: IssuedSession } & AuthResult)
  | {
      twoFactorRequired: true;
      challengeToken: string;
      expiresAt: Date;
      email: string;
      fullName: string;
    };

export function contextFromRequest(req: Request) {
  return { ip: req.ip, userAgent: req.header('user-agent') ?? undefined };
}

export async function register(input: RegisterInput, req: Request): Promise<AuthResult> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new ConflictError('An account with this email already exists');

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const user = await prisma.user.create({
    data: { email: input.email, fullName: input.fullName, passwordHash, role: 'USER' },
  });

  const rawToken = randomToken(32);
  await prisma.emailVerificationToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(rawToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  const session = await createSession(user, contextFromRequest(req));
  const delivery = await sendVerificationEmail(user.email, rawToken).catch((err) => {
    logger.warn({ err }, 'Verification email could not be sent');
    return { delivered: false };
  });

  await recordAudit({
    action: 'auth.register',
    resourceType: 'User',
    resourceId: user.id,
    actorId: user.id,
    ip: req.ip,
    userAgent: req.header('user-agent') ?? undefined,
  });

  return {
    user: publicUser(user),
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    ...(env.isProd || delivery.delivered ? {} : { devVerificationToken: rawToken }),
    verificationEmailDelivered: delivery.delivered,
  };
}

export async function login(input: { email: string; password: string }, req: Request): Promise<LoginResult> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  // Always run a hash comparison to avoid user enumeration through timing. Accounts
  // created through an identity provider have no password and fail here by design.
  const valid = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) throw new UnauthorizedError('Invalid email or password');
  if (user.deletedAt) throw new UnauthorizedError('Invalid email or password');
  if (user.status === 'SUSPENDED') throw new UnauthorizedError('This account has been suspended');
  if (user.status === 'DEACTIVATED') throw new UnauthorizedError('This account has been deactivated');

  if (user.twoFactorEnabled) {
    const challenge = await createTwoFactorChallenge(user.id, contextFromRequest(req));
    await recordAudit({
      action: 'auth.two_factor_challenge_issued',
      resourceType: 'User',
      resourceId: user.id,
      actorId: user.id,
      ip: req.ip,
      userAgent: req.header('user-agent') ?? undefined,
    });
    return {
      twoFactorRequired: true,
      challengeToken: challenge.token,
      expiresAt: challenge.expiresAt,
      email: user.email,
      fullName: user.fullName,
    };
  }

  const session = await createSession(user, contextFromRequest(req));
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await recordAudit({
    action: 'auth.login',
    resourceType: 'User',
    resourceId: user.id,
    actorId: user.id,
    ip: req.ip,
    userAgent: req.header('user-agent') ?? undefined,
  });

  return {
    twoFactorRequired: false,
    user: publicUser(user),
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    session,
  };
}

/** Second step of a two-factor sign-in: exchanges the ticket plus code for a session. */
export async function verifyTwoFactorLogin(
  challengeToken: string,
  code: string,
  req: Request,
): Promise<AuthResult & { session: IssuedSession }> {
  const user = await verifyTwoFactorChallenge(challengeToken, code);
  const session = await createSession(user, contextFromRequest(req));
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  await recordAudit({
    action: 'auth.login',
    resourceType: 'User',
    resourceId: user.id,
    actorId: user.id,
    ip: req.ip,
    userAgent: req.header('user-agent') ?? undefined,
    metadata: { secondFactor: 'totp' },
  });

  return {
    user: publicUser(user),
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    session,
  };
}

export async function refresh(rawToken: string | undefined, req: Request) {
  if (!rawToken) throw new UnauthorizedError('No refresh token provided');
  const rotated = await rotateRefreshToken(rawToken, contextFromRequest(req));
  const user = await prisma.user.findUnique({
    where: { id: rotated.userId },
    include: { linkedAccounts: { select: { provider: true } } },
  });
  if (!user) throw new UnauthorizedError('Account not found');
  return {
    user: publicUser(
      user,
      user.linkedAccounts.map((account) => account.provider),
    ),
    accessToken: rotated.accessToken,
    refreshToken: rotated.refreshToken,
  };
}

export async function logout(rawToken: string | undefined, userId: string | undefined) {
  if (rawToken) await revokeRefreshToken(rawToken);
  if (userId) {
    await recordAudit({ action: 'auth.logout', resourceType: 'User', resourceId: userId, actorId: userId });
  }
}

export async function logoutAll(userId: string) {
  const count = await revokeAllSessions(userId);
  await recordAudit({ action: 'auth.logout_all', resourceType: 'User', resourceId: userId, actorId: userId });
  return count;
}

export async function verifyEmail(token: string) {
  const record = await prisma.emailVerificationToken.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!record || record.expiresAt.getTime() < Date.now()) {
    throw new ValidationError('This verification link is invalid or has expired');
  }
  if (record.usedAt) {
    if (record.user.emailVerifiedAt) {
      return { email: record.user.email, alreadyVerified: true };
    }
    throw new ValidationError('This verification link is invalid or has expired');
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.emailVerificationToken.updateMany({
      where: { userId: record.userId, usedAt: null },
      data: { usedAt: now },
    }),
    prisma.user.update({
      where: { id: record.userId },
      data: { emailVerifiedAt: record.user.emailVerifiedAt ?? now },
    }),
  ]);
  await recordAudit({
    action: 'auth.email_verified',
    resourceType: 'User',
    resourceId: record.userId,
    actorId: record.userId,
  });
  return { email: record.user.email, alreadyVerified: false };
}

export async function resendVerification(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('User');
  if (user.emailVerifiedAt) return { alreadyVerified: true, delivered: false };

  const rawToken = randomToken(32);
  await prisma.$transaction([
    prisma.emailVerificationToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.emailVerificationToken.create({
      data: {
        userId,
        tokenHash: sha256(rawToken),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    }),
  ]);
  const delivery = await sendVerificationEmail(user.email, rawToken).catch((err) => {
    logger.warn({ err, userId }, 'Verification email could not be sent');
    return { delivered: false };
  });
  return {
    alreadyVerified: false,
    delivered: delivery.delivered,
    ...(env.isProd || delivery.delivered ? {} : { devToken: rawToken }),
  };
}

export async function forgotPassword(email: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  // Respond identically whether or not the account exists.
  if (!user || user.deletedAt) return { accepted: true as const };
  const rawToken = randomToken(32);
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(rawToken),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  const delivery = await sendPasswordResetEmail(user.email, rawToken).catch(() => ({ delivered: false }));
  await recordAudit({
    action: 'auth.password_reset_requested',
    resourceType: 'User',
    resourceId: user.id,
    actorId: user.id,
  });
  return {
    accepted: true as const,
    ...(env.isProd || delivery.delivered ? {} : { devToken: rawToken }),
  };
}

export async function resetPassword(token: string, newPassword: string) {
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: sha256(token) },
  });
  if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
    throw new ValidationError('This reset link is invalid or has expired');
  }
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await prisma.$transaction([
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
  await recordAudit({
    action: 'auth.password_reset_completed',
    resourceType: 'User',
    resourceId: record.userId,
    actorId: record.userId,
  });
  return { success: true };
}

export async function changePassword(userId: string, currentPassword: string | undefined, newPassword: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('User');

  const isSettingPassword = !user.passwordHash;
  if (!isSettingPassword) {
    const valid = currentPassword ? await bcrypt.compare(currentPassword, user.passwordHash as string) : false;
    if (!valid) throw new ValidationError('Current password is incorrect');
    if (await bcrypt.compare(newPassword, user.passwordHash as string)) {
      throw new ValidationError('New password must be different from the current password');
    }
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  await revokeAllSessions(userId);
  await recordAudit({
    action: isSettingPassword ? 'auth.password_set' : 'auth.password_changed',
    resourceType: 'User',
    resourceId: userId,
    actorId: userId,
  });
  return { success: true, passwordSet: isSettingPassword };
}

export async function getProfile(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      _count: {
        select: {
          documents: { where: { scope: 'LIBRARY', deletedAt: null } },
          chatSessions: true,
          researchProjects: true,
        },
      },
      organization: { select: { id: true, name: true, slug: true } },
      linkedAccounts: { select: { provider: true, email: true, lastLoginAt: true } },
    },
  });
  if (!user) throw new NotFoundError('User');
  return {
    ...publicUser(
      user,
      user.linkedAccounts.map((account) => account.provider),
    ),
    organization: user.organization,
    counts: user._count,
    lastLoginAt: user.lastLoginAt,
    linkedAccounts: user.linkedAccounts,
  };
}

export async function updateProfile(userId: string, data: { fullName?: string; avatarUrl?: string | null }) {
  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
      ...(data.avatarUrl !== undefined ? { avatarUrl: data.avatarUrl } : {}),
    },
  });
  await recordAudit({ action: 'user.profile_updated', resourceType: 'User', resourceId: userId, actorId: userId });
  return publicUser(user);
}
