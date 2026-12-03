import { Router } from 'express';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { asyncHandler } from '../../utils/http';
import { AppError, NotFoundError, UnauthorizedError } from '../../utils/errors';
import { validate } from '../../middleware/validate';
import { authLimiter } from '../../middleware/rateLimit';
import { authenticate, currentUser } from '../../middleware/auth';
import { revokeSessionFamily, listSessions, createSession } from '../../services/token.service';
import { auditFromRequest } from '../../services/audit.service';
import {
  OAUTH_PROVIDERS,
  completeOAuthSignIn,
  isOAuthProvider,
  oauthProviderStatus,
  beginOAuthSignIn,
} from '../../services/oauth.service';
import {
  changePassword,
  contextFromRequest,
  forgotPassword,
  getProfile,
  login,
  logout,
  logoutAll,
  refresh,
  register,
  resendVerification,
  resetPassword,
  updateProfile,
  verifyEmail,
  verifyTwoFactorLogin,
} from './auth.service';
import {
  disableTwoFactor,
  enableTwoFactor,
  createTwoFactorChallenge,
  regenerateRecoveryCodes,
  startTwoFactorSetup,
  twoFactorStatus,
} from './twoFactor.service';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  twoFactorDisableSchema,
  twoFactorEnableSchema,
  twoFactorRecoverySchema,
  twoFactorVerifySchema,
  updateProfileSchema,
  verifyEmailSchema,
} from './auth.schema';
import {
  REFRESH_COOKIE,
  clearOAuthStateCookie,
  clearRefreshCookie,
  readOAuthStateCookie,
  readRefresh,
  setOAuthStateCookie,
  setRefreshCookie,
} from './cookies';

export const authRouter = Router();

function frontendRedirect(path: string) {
  const base = env.FRONTEND_URL.replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function sanitizeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
  return value.slice(0, 500);
}

/** Redirects browser navigations back to the app with a machine-readable reason. */
function oauthFailureRedirect(provider: string, error: unknown) {
  const message = error instanceof Error ? error.message : 'Sign-in failed';
  const code = error instanceof AppError ? error.code : 'OAUTH_FAILED';
  return frontendRedirect(
    `/auth/login?oauth_error=${encodeURIComponent(code)}&oauth_message=${encodeURIComponent(message)}&provider=${encodeURIComponent(provider)}`,
  );
}

authRouter.post(
  '/register',
  authLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const result = await register(req.body, req);
    setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _refresh, ...body } = result;
    res.status(201).json(body);
  }),
);

authRouter.post(
  '/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const result = await login(req.body, req);
    if (result.twoFactorRequired) {
      res.json({
        twoFactorRequired: true,
        challengeToken: result.challengeToken,
        expiresAt: result.expiresAt,
        email: result.email,
        fullName: result.fullName,
      });
      return;
    }
    setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _refresh, session: _session, ...body } = result;
    res.json(body);
  }),
);

/** Second step of a two-factor sign-in (TOTP or a recovery code). */
authRouter.post(
  '/2fa/verify',
  authLimiter,
  validate(twoFactorVerifySchema),
  asyncHandler(async (req, res) => {
    const result = await verifyTwoFactorLogin(req.body.challengeToken, req.body.code, req);
    setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _refresh, session: _session, ...body } = result;
    res.json(body);
  }),
);

authRouter.get(
  '/2fa/status',
  authenticate,
  asyncHandler(async (req, res) => {
    res.json(await twoFactorStatus(currentUser(req).id));
  }),
);

authRouter.post(
  '/2fa/setup',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await startTwoFactorSetup(user.id));
  }),
);

authRouter.post(
  '/2fa/enable',
  authenticate,
  authLimiter,
  validate(twoFactorEnableSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await enableTwoFactor(user.id, req.body.code);
    await auditFromRequest(req, 'auth.two_factor_enabled', 'User', user.id);
    res.json(result);
  }),
);

authRouter.post(
  '/2fa/disable',
  authenticate,
  authLimiter,
  validate(twoFactorDisableSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await disableTwoFactor(user.id, req.body));
  }),
);

authRouter.post(
  '/2fa/recovery-codes',
  authenticate,
  authLimiter,
  validate(twoFactorRecoverySchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await regenerateRecoveryCodes(user.id, req.body));
  }),
);

authRouter.get('/oauth/providers', (_req, res) => {
  res.json({ providers: oauthProviderStatus(), redirectBase: env.oauthRedirectBase });
});

authRouter.get(
  '/oauth/:provider/start',
  asyncHandler(async (req, res) => {
    const provider = req.params.provider;
    if (!isOAuthProvider(provider)) throw new NotFoundError('Identity provider');

    clearOAuthStateCookie(res);
    if (!oauthProviderStatus()[provider]) {
      res.redirect(frontendRedirect(`/auth/login?oauth_error=${provider}_not_configured`));
      return;
    }

    const { url, stateCookie } = beginOAuthSignIn(provider, sanitizeReturnTo(req.query.redirect));
    setOAuthStateCookie(res, stateCookie);
    res.redirect(url);
  }),
);

authRouter.get(
  '/oauth/:provider/callback',
  asyncHandler(async (req, res) => {
    const provider = req.params.provider;
    if (!isOAuthProvider(provider)) throw new NotFoundError('Identity provider');

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const stateCookie = readOAuthStateCookie(req);
    clearOAuthStateCookie(res);

    if (typeof req.query.error === 'string') {
      logger.warn({ provider, error: req.query.error }, 'Identity provider returned an error');
      res.redirect(frontendRedirect(`/auth/login?oauth_error=provider_denied&provider=${provider}`));
      return;
    }

    try {
      if (!code || !state) throw new UnauthorizedError('The sign-in response was incomplete.');
      const result = await completeOAuthSignIn({ provider, code, state, stateCookie, req });

      if (result.user.twoFactorEnabled) {
        const challenge = await createTwoFactorChallenge(result.user.id, contextFromRequest(req));
        res.redirect(
          frontendRedirect(
            `/auth/two-factor?challenge=${encodeURIComponent(challenge.token)}&provider=${provider}`,
          ),
        );
        return;
      }

      const session = await createSession(result.user, contextFromRequest(req));
      setRefreshCookie(res, session.refreshToken);
      await prisma.user.update({ where: { id: result.user.id }, data: { lastLoginAt: new Date() } });
      res.redirect(frontendRedirect('/auth/callback?status=ok'));
    } catch (err) {
      logger.warn({ err, provider }, 'OAuth sign-in failed');
      res.redirect(oauthFailureRedirect(provider, err));
    }
  }),
);

authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const result = await refresh(readRefresh(req), req);
    setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _refresh, ...body } = result;
    res.json(body);
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    await logout(readRefresh(req), undefined);
    clearRefreshCookie(res);
    res.status(204).end();
  }),
);

authRouter.post(
  '/logout-all',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const revoked = await logoutAll(user.id);
    clearRefreshCookie(res);
    res.json({ revokedSessions: revoked });
  }),
);

authRouter.post(
  '/verify-email',
  authLimiter,
  validate(verifyEmailSchema),
  asyncHandler(async (req, res) => {
    const result = await verifyEmail(req.body.token);
    res.json(result);
  }),
);

authRouter.post(
  '/resend-verification',
  authLimiter,
  authenticate,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await resendVerification(user.id));
  }),
);

authRouter.post(
  '/forgot-password',
  authLimiter,
  validate(forgotPasswordSchema),
  asyncHandler(async (req, res) => {
    res.json(await forgotPassword(req.body.email));
  }),
);

authRouter.post(
  '/reset-password',
  authLimiter,
  validate(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const result = await resetPassword(req.body.token, req.body.password);
    clearRefreshCookie(res);
    res.json(result);
  }),
);

authRouter.post(
  '/change-password',
  authenticate,
  authLimiter,
  validate(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const result = await changePassword(user.id, req.body.currentPassword, req.body.newPassword);
    clearRefreshCookie(res);
    await auditFromRequest(req, 'auth.change_password', 'User', user.id);
    res.json(result);
  }),
);

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await getProfile(user.id));
  }),
);

authRouter.patch(
  '/me',
  authenticate,
  validate(updateProfileSchema),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    res.json(await updateProfile(user.id, req.body));
  }),
);

authRouter.get(
  '/sessions',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const items = await listSessions(user.id);
    res.json({ items: items.map((s) => ({ ...s, current: s.id === user.sessionId })) });
  }),
);

authRouter.delete(
  '/sessions/:sessionId',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const sessionId = req.params.sessionId;
    if (!sessionId) throw new UnauthorizedError('Session id required');
    const revoked = await revokeSessionFamily(user.id, sessionId);
    await auditFromRequest(req, 'auth.session_revoked', 'Session', sessionId);
    res.json({ revoked });
  }),
);

export { REFRESH_COOKIE, OAUTH_PROVIDERS };
