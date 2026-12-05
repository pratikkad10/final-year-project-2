import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const tokenFindUnique = vi.fn();
const tokenUpdateMany = vi.fn();
const tokenCreate = vi.fn();
const userFindUnique = vi.fn();
const userUpdate = vi.fn();
const prismaTransaction = vi.fn(async (ops: unknown[]) => Promise.all(ops as Promise<unknown>[]));
const sendMail = vi.fn();

vi.mock('../../../config/prisma', () => ({
  prisma: {
    emailVerificationToken: {
      findUnique: (...args: unknown[]) => tokenFindUnique(...args),
      updateMany: (...args: unknown[]) => tokenUpdateMany(...args),
      create: (...args: unknown[]) => tokenCreate(...args),
    },
    user: {
      findUnique: (...args: unknown[]) => userFindUnique(...args),
      update: (...args: unknown[]) => userUpdate(...args),
    },
    $transaction: (ops: unknown[]) => prismaTransaction(ops),
  },
}));

vi.mock('../../../services/audit.service', () => ({
  recordAudit: vi.fn(),
}));

vi.mock('../../../services/token.service', () => ({
  createSession: vi.fn(),
  revokeAllSessions: vi.fn(),
  revokeRefreshToken: vi.fn(),
  rotateRefreshToken: vi.fn(),
  verifyAccessToken: vi.fn(),
}));

vi.mock('./twoFactor.service', () => ({
  createTwoFactorChallenge: vi.fn(),
  verifyTwoFactorChallenge: vi.fn(),
}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: (...args: unknown[]) => sendMail(...args),
    }),
  },
}));

import { resendVerification, verifyEmail } from '../auth.service';
import { sendPasswordResetEmail, sendVerificationEmail } from '../../../services/email.service';
import { requireVerified } from '../../../middleware/auth';
import { env } from '../../../config/env';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('email verification links, verification handler, and access restriction', () => {
  it('generates /auth/verify-email and /auth/reset-password links matching the frontend routes', async () => {
    const origHost = env.SMTP_HOST;
    (env as { SMTP_HOST: string }).SMTP_HOST = 'smtp.example.com';
    sendMail.mockResolvedValue({ messageId: 'ok' });

    try {
      await sendVerificationEmail('counsel@example.com', 'abc+123');
      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'counsel@example.com',
          text: expect.stringContaining('/auth/verify-email?token=abc%2B123'),
          html: expect.stringContaining('/auth/verify-email?token=abc%2B123'),
        }),
      );

      await sendPasswordResetEmail('counsel@example.com', 'reset-xyz');
      expect(sendMail).toHaveBeenLastCalledWith(
        expect.objectContaining({
          text: expect.stringContaining('/auth/reset-password?token=reset-xyz'),
        }),
      );
    } finally {
      (env as { SMTP_HOST: string }).SMTP_HOST = origHost;
    }
  });

  it('verifies email, invalidates open verification tokens, and handles repeat opens cleanly', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    tokenFindUnique.mockResolvedValueOnce({
      id: 'tok-1',
      userId: 'user-1',
      usedAt: null,
      expiresAt,
      user: { id: 'user-1', email: 'counsel@example.com', emailVerifiedAt: null },
    });
    tokenUpdateMany.mockResolvedValue({ count: 1 });
    userUpdate.mockResolvedValue({ id: 'user-1', emailVerifiedAt: new Date() });

    const first = await verifyEmail('valid-token');
    expect(first).toEqual({ email: 'counsel@example.com', alreadyVerified: false });
    expect(tokenUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1', usedAt: null } }),
    );
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'user-1' } }),
    );

    tokenFindUnique.mockResolvedValueOnce({
      id: 'tok-1',
      userId: 'user-1',
      usedAt: new Date(),
      expiresAt,
      user: { id: 'user-1', email: 'counsel@example.com', emailVerifiedAt: new Date() },
    });

    const repeat = await verifyEmail('valid-token');
    expect(repeat).toEqual({ email: 'counsel@example.com', alreadyVerified: true });
  });

  it('rejects expired verification tokens and short-circuits resend for verified accounts', async () => {
    tokenFindUnique.mockResolvedValueOnce({
      id: 'tok-expired',
      userId: 'user-1',
      usedAt: null,
      expiresAt: new Date(Date.now() - 1000),
      user: { id: 'user-1', email: 'counsel@example.com', emailVerifiedAt: null },
    });

    await expect(verifyEmail('expired-token')).rejects.toThrow('This verification link is invalid or has expired');

    userFindUnique.mockResolvedValueOnce({
      id: 'user-1',
      email: 'counsel@example.com',
      emailVerifiedAt: new Date(),
    });
    await expect(resendVerification('user-1')).resolves.toEqual({ alreadyVerified: true, delivered: false });
  });

  it('blocks unverified users from workspace routes with 403 EMAIL_NOT_VERIFIED and allows verified users', () => {
    const next = vi.fn() as unknown as NextFunction;
    requireVerified(
      { user: { id: 'u1', email: 'u1@example.com', fullName: 'Test', role: 'USER', emailVerified: false, sessionId: 's1' } } as unknown as Request,
      {} as Response,
      next,
    );
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403, code: 'EMAIL_NOT_VERIFIED' }),
    );

    const nextVerified = vi.fn() as unknown as NextFunction;
    requireVerified(
      { user: { id: 'u1', email: 'u1@example.com', fullName: 'Test', role: 'USER', emailVerified: true, sessionId: 's1' } } as unknown as Request,
      {} as Response,
      nextVerified,
    );
    expect(nextVerified).toHaveBeenCalledWith();
  });
});
