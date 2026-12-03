import type { Request, Response } from 'express';
import { env } from '../../config/env';

export const REFRESH_COOKIE = 'lra_refresh';
export const OAUTH_STATE_COOKIE = 'lra_oauth_state';
const OAUTH_STATE_PATH = '/api/auth/oauth';

export function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/api/auth',
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

export function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    ...refreshCookieOptions(),
    maxAge: env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
}

export function readRefresh(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, string> | undefined;
  return cookies?.[REFRESH_COOKIE];
}

function oauthStateCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: OAUTH_STATE_PATH,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

/** Short-lived, encrypted cookie that survives the redirect to the identity provider. */
export function setOAuthStateCookie(res: Response, value: string) {
  res.cookie(OAUTH_STATE_COOKIE, value, { ...oauthStateCookieOptions(), maxAge: 10 * 60 * 1000 });
}

export function clearOAuthStateCookie(res: Response) {
  res.clearCookie(OAUTH_STATE_COOKIE, oauthStateCookieOptions());
}

export function readOAuthStateCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, string> | undefined;
  return cookies?.[OAUTH_STATE_COOKIE];
}
