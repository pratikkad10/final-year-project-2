import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import type { User } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../../utils/crypto';
import { buildOtpauthUrl, formatTotpSecret, generateTotpSecret, verifyTotp } from '../../utils/totp';
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from '../../utils/errors';
import { recordAudit } from '../../services/audit.service';

const RECOVERY_CODE_COUNT = 10;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGE_ATTEMPTS = 5;

function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^a-z0-9]/gi, '').toUpperCase();
}

/**
 * A code is accepted if it is a valid TOTP for the stored secret or an unused
 * recovery code, which is consumed on use.
 */
async function verifySecondFactor(user: User, code: string): Promise<boolean> {
  const trimmed = code.trim();
  if (!trimmed) return false;

  if (user.twoFactorSecretCiphertext) {
    const secret = decryptSecret(user.twoFactorSecretCiphertext);
    if (secret && verifyTotp(trimmed, secret)) return true;
  }

  const normalized = normalizeRecoveryCode(trimmed);
  if (normalized.length < 8) return false;
  const recovery = await prisma.twoFactorRecoveryCode.findFirst({
    where: { userId: user.id, codeHash: sha256(normalized), usedAt: null },
  });
  if (!recovery) return false;

  await prisma.twoFactorRecoveryCode.update({ where: { id: recovery.id }, data: { usedAt: new Date() } });
  logger.info({ userId: user.id }, 'Two-factor recovery code used');
  return true;
}

async function loadUser(userId: string): Promise<User> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deletedAt) throw new NotFoundError('User');
  return user;
}

export async function twoFactorStatus(userId: string) {
  const [user, remaining] = await Promise.all([
    loadUser(userId),
    prisma.twoFactorRecoveryCode.count({ where: { userId, usedAt: null } }),
  ]);
  return {
    enabled: user.twoFactorEnabled,
    confirmedAt: user.twoFactorConfirmedAt,
    pendingSetup: Boolean(user.twoFactorSecretCiphertext) && !user.twoFactorEnabled,
    recoveryCodesRemaining: user.twoFactorEnabled ? remaining : 0,
    issuer: env.twoFactorIssuer,
  };
}

export async function startTwoFactorSetup(userId: string) {
  const user = await loadUser(userId);
  if (user.twoFactorEnabled) throw new ConflictError('Two-factor authentication is already enabled.');

  const secret = generateTotpSecret();
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorSecretCiphertext: encryptSecret(secret) },
  });

  const otpauthUrl = buildOtpauthUrl({
    secret,
    accountName: user.email,
    issuer: env.twoFactorIssuer,
  });

  let qrSvg: string | null = null;
  try {
    qrSvg = await QRCode.toString(otpauthUrl, { type: 'svg', margin: 1, width: 220, errorCorrectionLevel: 'M' });
  } catch (err) {
    logger.warn({ err, userId }, 'Failed to render the two-factor QR code');
  }

  return {
    secret,
    formattedSecret: formatTotpSecret(secret),
    otpauthUrl,
    qrSvg,
    issuer: env.twoFactorIssuer,
  };
}

export async function enableTwoFactor(userId: string, code: string) {
  const user = await loadUser(userId);
  if (user.twoFactorEnabled) throw new ConflictError('Two-factor authentication is already enabled.');
  if (!user.twoFactorSecretCiphertext) {
    throw new ValidationError('Start the two-factor setup before confirming a code.');
  }

  const secret = decryptSecret(user.twoFactorSecretCiphertext);
  if (!secret) throw new ValidationError('The pending secret is unreadable. Start the setup again.');
  if (!verifyTotp(code.trim(), secret)) {
    throw new ValidationError('That code is not valid. Check your authenticator app and try again.');
  }

  const recoveryCodes = generateRecoveryCodes();
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: true, twoFactorConfirmedAt: new Date() },
    }),
    prisma.twoFactorRecoveryCode.deleteMany({ where: { userId } }),
    prisma.twoFactorRecoveryCode.createMany({
      data: recoveryCodes.map((value) => ({ userId, codeHash: sha256(normalizeRecoveryCode(value)) })),
    }),
  ]);

  await recordAudit({
    action: 'auth.two_factor_enabled',
    resourceType: 'User',
    resourceId: userId,
    actorId: userId,
  });

  return { recoveryCodes };
}

export async function disableTwoFactor(
  userId: string,
  input: { code: string; password?: string },
): Promise<{ success: true }> {
  const user = await loadUser(userId);
  if (!user.twoFactorEnabled) throw new ValidationError('Two-factor authentication is not enabled.');

  if (user.passwordHash) {
    if (!input.password) throw new ValidationError('Enter your password to turn off two-factor authentication.');
    const passwordValid = await bcrypt.compare(input.password, user.passwordHash);
    if (!passwordValid) throw new ValidationError('Your password is incorrect.');
  }

  const valid = await verifySecondFactor(user, input.code);
  if (!valid) throw new ValidationError('That code is not valid.');

  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { twoFactorEnabled: false, twoFactorSecretCiphertext: null, twoFactorConfirmedAt: null },
    }),
    prisma.twoFactorRecoveryCode.deleteMany({ where: { userId } }),
    prisma.twoFactorChallenge.updateMany({
      where: { userId, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
  ]);

  await recordAudit({
    action: 'auth.two_factor_disabled',
    resourceType: 'User',
    resourceId: userId,
    actorId: userId,
  });

  return { success: true };
}

export async function regenerateRecoveryCodes(
  userId: string,
  input: { code: string; password?: string },
) {
  const user = await loadUser(userId);
  if (!user.twoFactorEnabled) throw new ValidationError('Two-factor authentication is not enabled.');

  if (user.passwordHash && input.password) {
    const passwordValid = await bcrypt.compare(input.password, user.passwordHash);
    if (!passwordValid) throw new ValidationError('Your password is incorrect.');
  }

  const valid = await verifySecondFactor(user, input.code);
  if (!valid) throw new ValidationError('That code is not valid.');

  const recoveryCodes = generateRecoveryCodes();
  await prisma.$transaction([
    prisma.twoFactorRecoveryCode.deleteMany({ where: { userId } }),
    prisma.twoFactorRecoveryCode.createMany({
      data: recoveryCodes.map((value) => ({ userId, codeHash: sha256(normalizeRecoveryCode(value)) })),
    }),
  ]);

  await recordAudit({
    action: 'auth.two_factor_recovery_codes_regenerated',
    resourceType: 'User',
    resourceId: userId,
    actorId: userId,
  });

  return { recoveryCodes };
}

export async function createTwoFactorChallenge(
  userId: string,
  ctx: { ip?: string; userAgent?: string } = {},
) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);

  await prisma.twoFactorChallenge.create({
    data: {
      userId,
      tokenHash: sha256(token),
      expiresAt,
      maxAttempts: MAX_CHALLENGE_ATTEMPTS,
      ipAddress: ctx.ip?.slice(0, 100),
      userAgent: ctx.userAgent?.slice(0, 300),
    },
  });

  // Opportunistic cleanup of stale tickets.
  await prisma.twoFactorChallenge
    .deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } })
    .catch(() => undefined);

  return { token, expiresAt };
}

/**
 * Validates the short-lived challenge ticket together with the second factor and
 * returns the authenticated user. The ticket is single-use and attempt-limited.
 */
export async function verifyTwoFactorChallenge(challengeToken: string, code: string): Promise<User> {
  const challenge = await prisma.twoFactorChallenge.findUnique({
    where: { tokenHash: sha256(challengeToken) },
    include: { user: true },
  });

  if (!challenge || challenge.consumedAt) {
    throw new UnauthorizedError('This verification session has expired. Sign in again.');
  }
  if (challenge.expiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError('This verification session has expired. Sign in again.');
  }
  if (challenge.attempts >= challenge.maxAttempts) {
    throw new UnauthorizedError('Too many incorrect codes. Sign in again to request a new session.');
  }

  const user = challenge.user;
  if (!user.twoFactorEnabled) {
    throw new UnauthorizedError('Two-factor authentication is not enabled for this account.');
  }
  if (user.status !== 'ACTIVE' || user.deletedAt) {
    throw new UnauthorizedError('This account is not active.');
  }

  const valid = await verifySecondFactor(user, code);
  if (!valid) {
    const updated = await prisma.twoFactorChallenge.update({
      where: { id: challenge.id },
      data: { attempts: { increment: 1 } },
    });
    if (updated.attempts >= updated.maxAttempts) {
      await prisma.twoFactorChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
    }
    throw new UnauthorizedError('That code is not valid.');
  }

  await prisma.twoFactorChallenge.update({
    where: { id: challenge.id },
    data: { consumedAt: new Date() },
  });

  return user;
}
