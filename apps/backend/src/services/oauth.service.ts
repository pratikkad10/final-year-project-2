import crypto from 'node:crypto';
import type { Request } from 'express';
import type { OAuthProvider as PrismaOAuthProvider, User } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import { constantTimeEqual, decryptSecret, encryptSecret, randomToken } from '../utils/crypto';
import { ConflictError, ForbiddenError, UnauthorizedError } from '../utils/errors';
import { recordAudit } from './audit.service';

export type OAuthProviderId = 'google' | 'microsoft';

const STATE_TTL_MS = 10 * 60 * 1000;
const JWKS_TTL_MS = 60 * 60 * 1000;
const HTTP_TIMEOUT_MS = 10_000;

export const OAUTH_PROVIDERS: Record<OAuthProviderId, { label: string; prisma: PrismaOAuthProvider }> = {
  google: { label: 'Google', prisma: 'GOOGLE' },
  microsoft: { label: 'Microsoft', prisma: 'MICROSOFT' },
};

export function isOAuthProvider(value: unknown): value is OAuthProviderId {
  return value === 'google' || value === 'microsoft';
}

function credentials(provider: OAuthProviderId) {
  return provider === 'google'
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
    : { clientId: env.MICROSOFT_CLIENT_ID, clientSecret: env.MICROSOFT_CLIENT_SECRET };
}

export function providerConfigured(provider: OAuthProviderId): boolean {
  const { clientId, clientSecret } = credentials(provider);
  return Boolean(clientId && clientSecret);
}

export function oauthProviderStatus(): Record<OAuthProviderId, boolean> {
  return { google: providerConfigured('google'), microsoft: providerConfigured('microsoft') };
}

function microsoftTenant(): string {
  const tenant = env.MICROSOFT_TENANT.trim();
  return /^[A-Za-z0-9.-]+$/.test(tenant) ? tenant : 'common';
}

export function oauthRedirectUri(provider: OAuthProviderId): string {
  return `${env.oauthRedirectBase}/api/auth/oauth/${provider}/callback`;
}

interface ProviderEndpoints {
  authorization: string;
  token: string;
  jwks: string;
  userInfo: string;
}

function endpoints(provider: OAuthProviderId): ProviderEndpoints {
  if (provider === 'google') {
    return {
      authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      jwks: 'https://www.googleapis.com/oauth2/v3/certs',
      userInfo: 'https://openidconnect.googleapis.com/v1/userinfo',
    };
  }
  const tenant = microsoftTenant();
  return {
    authorization: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    token: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    jwks: `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`,
    userInfo: 'https://graph.microsoft.com/oidc/userinfo',
  };
}

export interface OAuthStatePayload {
  provider: OAuthProviderId;
  state: string;
  codeVerifier: string;
  nonce: string;
  returnTo: string;
  issuedAt: number;
}

/**
 * Builds the provider authorization URL together with the encrypted, short-lived
 * cookie that carries the state, PKCE verifier and nonce back to the callback.
 */
export function beginOAuthSignIn(
  provider: OAuthProviderId,
  returnTo = '/',
): { url: string; stateCookie: string } {
  const { clientId } = credentials(provider);
  const def = endpoints(provider);
  const state = randomToken(24);
  const nonce = randomToken(24);
  const codeVerifier = randomToken(48);
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: oauthRedirectUri(provider),
    scope: provider === 'google' ? 'openid email profile' : 'openid email profile offline_access',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  const payload: OAuthStatePayload = {
    provider,
    state,
    codeVerifier,
    nonce,
    returnTo,
    issuedAt: Date.now(),
  };

  return {
    url: `${def.authorization}?${params.toString()}`,
    stateCookie: encryptSecret(JSON.stringify(payload)),
  };
}

export function parseOAuthState(cookieValue: string | undefined, provider: OAuthProviderId): OAuthStatePayload {
  if (!cookieValue) throw new UnauthorizedError('The sign-in session expired. Please start again.');
  const decrypted = decryptSecret(cookieValue);
  if (!decrypted) throw new UnauthorizedError('The sign-in session could not be read. Please start again.');

  let payload: OAuthStatePayload;
  try {
    payload = JSON.parse(decrypted) as OAuthStatePayload;
  } catch {
    throw new UnauthorizedError('The sign-in session could not be read. Please start again.');
  }

  if (payload.provider !== provider) {
    throw new UnauthorizedError('The sign-in session does not match this provider. Please start again.');
  }
  if (!payload.issuedAt || Date.now() - payload.issuedAt > STATE_TTL_MS) {
    throw new UnauthorizedError('The sign-in session expired. Please start again.');
  }
  return payload;
}

interface Jwk extends crypto.JsonWebKey {
  kid?: string;
  use?: string;
}

const jwksCache = new Map<string, { keys: Jwk[]; expiresAt: number }>();

async function fetchJwks(uri: string): Promise<Jwk[]> {
  const cached = jwksCache.get(uri);
  if (cached && cached.expiresAt > Date.now()) return cached.keys;

  const response = await fetch(uri, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new UnauthorizedError('The identity provider keys could not be loaded. Please try again.');
  }
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  if (!keys.length) throw new UnauthorizedError('The identity provider returned no signing keys.');
  jwksCache.set(uri, { keys, expiresAt: Date.now() + JWKS_TTL_MS });
  return keys;
}

interface IdTokenClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  iat?: number;
  nbf?: number;
  nonce?: string;
  sub?: string;
  tid?: string;
  oid?: string;
  email?: string;
  email_verified?: boolean | string;
  preferred_username?: string;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

async function verifyIdToken(
  provider: OAuthProviderId,
  idToken: string,
  expectedNonce: string,
): Promise<IdTokenClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new UnauthorizedError('The identity token is malformed.');

  const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string];
  let header: { alg?: string; kid?: string };
  let claims: IdTokenClaims;
  try {
    header = JSON.parse(Buffer.from(rawHeader, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
    claims = JSON.parse(Buffer.from(rawPayload, 'base64url').toString('utf8')) as IdTokenClaims;
  } catch {
    throw new UnauthorizedError('The identity token could not be decoded.');
  }

  if (header.alg !== 'RS256') throw new UnauthorizedError('Unsupported identity token algorithm.');

  const keys = await fetchJwks(endpoints(provider).jwks);
  const candidates = header.kid ? keys.filter((key) => key.kid === header.kid) : keys;
  const signed = Buffer.from(`${rawHeader}.${rawPayload}`);
  const signature = Buffer.from(rawSignature, 'base64url');

  let signatureValid = false;
  for (const jwk of candidates) {
    try {
      const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      if (crypto.verify('RSA-SHA256', signed, publicKey, signature)) {
        signatureValid = true;
        break;
      }
    } catch {
      // Ignore keys that cannot be imported and try the next one.
    }
  }
  if (!signatureValid) throw new UnauthorizedError('The identity token signature could not be verified.');

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp + 60 < nowSeconds) {
    throw new UnauthorizedError('The identity token has expired.');
  }
  if (typeof claims.iat === 'number' && claims.iat - 300 > nowSeconds) {
    throw new UnauthorizedError('The identity token was issued in the future.');
  }

  const { clientId } = credentials(provider);
  const audienceMatches =
    claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.includes(clientId));
  if (!audienceMatches) throw new UnauthorizedError('The identity token audience is not valid.');

  if (expectedNonce && claims.nonce !== expectedNonce) {
    throw new UnauthorizedError('The identity token nonce is not valid.');
  }

  if (provider === 'google') {
    const validIssuer = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
    if (!validIssuer) throw new UnauthorizedError('The identity token issuer is not valid.');
  } else {
    const tenant = microsoftTenant();
    if (typeof claims.tid !== 'string' || claims.iss !== `https://login.microsoftonline.com/${claims.tid}/v2.0`) {
      throw new UnauthorizedError('The identity token issuer is not valid.');
    }
    if (!['common', 'organizations', 'consumers'].includes(tenant) && claims.tid !== tenant) {
      throw new UnauthorizedError('This Microsoft account is not in the configured organisation.');
    }
  }

  return claims;
}

async function exchangeAuthorizationCode(
  provider: OAuthProviderId,
  code: string,
  codeVerifier: string,
): Promise<{ idToken: string; accessToken: string | null }> {
  const { clientId, clientSecret } = credentials(provider);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: oauthRedirectUri(provider),
    client_id: clientId,
    client_secret: clientSecret,
    code_verifier: codeVerifier,
  });

  let response: Response;
  try {
    response = await fetch(endpoints(provider).token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
  } catch (err) {
    logger.error({ err, provider }, 'OAuth token endpoint was unreachable');
    throw new UnauthorizedError('The identity provider could not be reached. Please try again.');
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    logger.warn({ provider, status: response.status, detail: detail.slice(0, 300) }, 'OAuth code exchange failed');
    throw new UnauthorizedError('The identity provider rejected this sign-in attempt.');
  }

  const tokens = (await response.json()) as { id_token?: string; access_token?: string };
  if (!tokens.id_token) throw new UnauthorizedError('The identity provider did not return an identity token.');
  return { idToken: tokens.id_token, accessToken: tokens.access_token ?? null };
}

interface ProviderUserInfo {
  email?: string;
  mail?: string;
  preferred_username?: string;
  name?: string;
  picture?: string;
}

async function fetchUserInfo(provider: OAuthProviderId, accessToken: string | null): Promise<ProviderUserInfo> {
  if (!accessToken) return {};
  try {
    const response = await fetch(endpoints(provider).userInfo, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!response.ok) return {};
    return (await response.json()) as ProviderUserInfo;
  } catch (err) {
    logger.warn({ err, provider }, 'OAuth userinfo lookup failed');
    return {};
  }
}

export interface OAuthProfile {
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  avatarUrl: string | null;
}

async function buildProfile(
  provider: OAuthProviderId,
  claims: IdTokenClaims,
  accessToken: string | null,
): Promise<OAuthProfile> {
  const userInfo = await fetchUserInfo(provider, accessToken);
  const providerAccountId = String(claims.sub ?? claims.oid ?? '');
  if (!providerAccountId) throw new UnauthorizedError('The identity provider did not return an account id.');

  const emailCandidates = [userInfo.email, userInfo.mail, claims.email, userInfo.preferred_username, claims.preferred_username];
  const email = emailCandidates.find((value): value is string => typeof value === 'string' && value.includes('@'));
  if (!email) {
    throw new UnauthorizedError(
      'The identity provider did not share an email address. Grant email access and try again.',
    );
  }

  // Google always sets email_verified; Microsoft exposes the mailbox either as the
  // `email` claim or as the sign-in address (preferred_username / Graph mail).
  const emailVerified =
    provider === 'google'
      ? claims.email_verified === true || claims.email_verified === 'true'
      : Boolean(userInfo.email || userInfo.mail || claims.email) || email.includes('@');

  const fullName =
    (typeof claims.name === 'string' && claims.name.trim()) ||
    (typeof userInfo.name === 'string' && userInfo.name.trim()) ||
    email.split('@')[0] ||
    'Researcher';

  const avatar =
    (typeof claims.picture === 'string' && claims.picture) ||
    (typeof userInfo.picture === 'string' && userInfo.picture) ||
    null;

  return {
    providerAccountId,
    email: email.trim().toLowerCase(),
    emailVerified,
    fullName: fullName.slice(0, 120),
    avatarUrl: avatar,
  };
}

export interface OAuthSignInResult {
  user: User;
  created: boolean;
  linked: boolean;
  returnTo: string;
}

async function findOrCreateUser(
  provider: OAuthProviderId,
  profile: OAuthProfile,
  req: Request,
): Promise<OAuthSignInResult & { created: boolean; linked: boolean }> {
  const prismaProvider = OAUTH_PROVIDERS[provider].prisma;

  const linkedAccount = await prisma.linkedAccount.findUnique({
    where: { provider_providerAccountId: { provider: prismaProvider, providerAccountId: profile.providerAccountId } },
    include: { user: true },
  });

  if (linkedAccount) {
    const user = linkedAccount.user;
    if (user.deletedAt) throw new UnauthorizedError('This account is no longer available.');
    if (user.status === 'SUSPENDED') throw new UnauthorizedError('This account has been suspended.');
    if (user.status === 'DEACTIVATED') throw new UnauthorizedError('This account has been deactivated.');
    await prisma.linkedAccount.update({ where: { id: linkedAccount.id }, data: { lastLoginAt: new Date() } });
    await recordAudit({
      action: 'auth.oauth_login',
      resourceType: 'User',
      resourceId: user.id,
      actorId: user.id,
      ip: req.ip,
      userAgent: req.header('user-agent') ?? undefined,
      metadata: { provider },
    });
    return { user, created: false, linked: false, returnTo: '/' };
  }

  const existing = await prisma.user.findUnique({ where: { email: profile.email } });

  if (existing) {
    if (existing.deletedAt) throw new UnauthorizedError('This account is no longer available.');
    if (existing.status === 'SUSPENDED') throw new UnauthorizedError('This account has been suspended.');
    if (existing.status === 'DEACTIVATED') throw new UnauthorizedError('This account has been deactivated.');

    if (!profile.emailVerified) {
      throw new ConflictError(
        'An account with this email already exists. Sign in with your password once, then connect this provider from Settings.',
      );
    }

    const alreadyLinked = await prisma.linkedAccount.findUnique({
      where: { userId_provider: { userId: existing.id, provider: prismaProvider } },
    });

    if (!alreadyLinked) {
      await prisma.$transaction([
        prisma.linkedAccount.create({
          data: {
            userId: existing.id,
            provider: prismaProvider,
            providerAccountId: profile.providerAccountId,
            email: profile.email,
            displayName: profile.fullName,
            avatarUrl: profile.avatarUrl,
            lastLoginAt: new Date(),
          },
        }),
        prisma.user.update({
          where: { id: existing.id },
          data: {
            ...(existing.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }),
            ...(existing.avatarUrl ? {} : profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
          },
        }),
      ]);
      await recordAudit({
        action: 'auth.oauth_linked',
        resourceType: 'User',
        resourceId: existing.id,
        actorId: existing.id,
        ip: req.ip,
        userAgent: req.header('user-agent') ?? undefined,
        metadata: { provider },
      });
    }

    const user = await prisma.user.findUniqueOrThrow({ where: { id: existing.id } });
    return { user, created: false, linked: !alreadyLinked, returnTo: '/' };
  }

  const user = await prisma.user.create({
    data: {
      email: profile.email,
      fullName: profile.fullName,
      passwordHash: null,
      role: 'USER',
      status: 'ACTIVE',
      emailVerifiedAt: profile.emailVerified ? new Date() : null,
      avatarUrl: profile.avatarUrl,
      linkedAccounts: {
        create: {
          provider: prismaProvider,
          providerAccountId: profile.providerAccountId,
          email: profile.email,
          displayName: profile.fullName,
          avatarUrl: profile.avatarUrl,
          lastLoginAt: new Date(),
        },
      },
    },
  });

  await recordAudit({
    action: 'auth.oauth_registered',
    resourceType: 'User',
    resourceId: user.id,
    actorId: user.id,
    ip: req.ip,
    userAgent: req.header('user-agent') ?? undefined,
    metadata: { provider },
  });

  return { user, created: true, linked: false, returnTo: '/' };
}

export async function completeOAuthSignIn(input: {
  provider: OAuthProviderId;
  code: string;
  state: string;
  stateCookie: string | undefined;
  req: Request;
}): Promise<OAuthSignInResult> {
  const { provider, code, state, stateCookie, req } = input;
  if (!providerConfigured(provider)) {
    throw new ForbiddenError(`${OAUTH_PROVIDERS[provider].label} sign-in is not configured on this server.`);
  }

  const payload = parseOAuthState(stateCookie, provider);
  if (!constantTimeEqual(payload.state, state)) {
    throw new UnauthorizedError('The sign-in state did not match. Please start again.');
  }

  const tokens = await exchangeAuthorizationCode(provider, code, payload.codeVerifier);
  const claims = await verifyIdToken(provider, tokens.idToken, payload.nonce);
  const profile = await buildProfile(provider, claims, tokens.accessToken);
  const result = await findOrCreateUser(provider, profile, req);

  return { user: result.user, created: result.created, linked: result.linked, returnTo: payload.returnTo };
}
