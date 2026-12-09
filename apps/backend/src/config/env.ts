import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

function loadEnv() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(__dirname, '../../../../.env'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      dotenv.config({ path: file });
      return file;
    }
  }
  dotenv.config();
  return null;
}

export const envFile = loadEnv();

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : v === 'true' || v === '1'));

const optionalBool = () =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? undefined : v === 'true' || v === '1'));

const DEV_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const DEV_INTERNAL_KEY = 'dev-internal-service-key-change-me';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().default('Legal Research Assistant'),
  APP_URL: z.string().optional().default(''),
  SITE_URL: z.string().optional().default(''),
  APP_ORIGIN: z.string().optional().default(''),
  FRONTEND_URL: z.string().optional().default(''),
  PORT: z.coerce.number().int().positive().optional(),
  API_PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().optional().default(''),
  API_BASE_URL: z.string().optional().default(''),
  SERVE_FRONTEND: bool(false),
  FRONTEND_DIST_DIR: z.string().default('../frontend/dist'),
  RUN_WORKER_IN_PROCESS: bool(false),
  DIRECT_DATABASE_URL: z.string().optional().default(''),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  APP_SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'APP_SECRET_ENCRYPTION_KEY must be 64 hex characters (32 bytes)')
    .default(DEV_ENCRYPTION_KEY),
  COOKIE_DOMAIN: z.string().optional().default(''),
  COOKIE_SECURE: optionalBool(),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  MICROSOFT_CLIENT_ID: z.string().default(''),
  MICROSOFT_CLIENT_SECRET: z.string().default(''),
  MICROSOFT_TENANT: z.string().default('common'),
  // Public origin that serves /api/auth/oauth/<provider>/callback. Defaults to API_BASE_URL.
  OAUTH_REDIRECT_BASE: z.string().default(''),
  TWO_FACTOR_ISSUER: z.string().default(''),
  CORS_ORIGINS: z.string().optional().default(''),
  REDIS_URL: z.string().default('redis://localhost:6391'),
  QUEUE_PREFIX: z.string().default('lra'),
  S3_ENDPOINT_URL: z.string().optional().default(''),
  AWS_ENDPOINT_URL_S3: z.string().optional().default(''),
  AWS_S3_ENDPOINT: z.string().optional().default(''),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_PORT: z.coerce.number().int().positive().optional(),
  S3_USE_SSL: optionalBool(),
  S3_ACCESS_KEY: z.string().optional().default(''),
  AWS_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_KEY: z.string().optional().default(''),
  AWS_SECRET_ACCESS_KEY: z.string().optional().default(''),
  S3_BUCKET: z.string().optional().default(''),
  AWS_S3_BUCKET: z.string().optional().default(''),
  BUCKET_NAME: z.string().optional().default(''),
  S3_REGION: z.string().optional().default(''),
  AWS_REGION: z.string().optional().default(''),
  S3_FORCE_PATH_STYLE: optionalBool(),
  AWS_S3_FORCE_PATH_STYLE: optionalBool(),
  S3_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  INTERNAL_API_KEY: z.string().min(8).default(DEV_INTERNAL_KEY),
  AI_SERVICE_URL: z.string().default('http://localhost:8001'),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  LLM_PROVIDER: z.enum(['openrouter', 'openai-compatible', 'mock', 'none']).default('none'),
  LLM_MODEL: z.string().default(''),
  LLM_FALLBACK_MODEL: z.string().default(''),
  EMBEDDING_PROVIDER: z.enum(['openai-compatible', 'mock', 'none']).default('none'),
  EMBEDDING_MODEL: z.string().default(''),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().default(1536),
  RERANKER_PROVIDER: z.enum(['none', 'openai-compatible']).default('none'),
  AI_MAX_CONTEXT_CHUNKS: z.coerce.number().int().positive().default(12),
  AI_MAX_QUESTION_TOKENS: z.coerce.number().int().positive().default(1200),
  AI_DAILY_TOKEN_LIMIT: z.coerce.number().int().positive().default(200000),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(50),
  UPLOAD_DIR: z.string().default('./storage/uploads'),
  PROCESSING_CONCURRENCY: z.coerce.number().int().positive().default(2),
  ALLOW_DEV_PROVIDERS: bool(true),
  OCR_ENABLED: bool(false),
  OCR_PROVIDER: z.string().default('none'),
  OCR_LANGUAGE: z.string().default('eng'),
  OCR_MIN_CHARS_PER_PAGE: z.coerce.number().int().default(60),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  MAIL_FROM: z.string().default('Legal Research Assistant <no-reply@example.com>'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed. Check your .env file against .env.example.');
}

const raw = parsed.data;

function parseS3Config(input: typeof raw) {
  const endpointRaw = (
    input.S3_ENDPOINT_URL ||
    input.AWS_ENDPOINT_URL_S3 ||
    input.AWS_S3_ENDPOINT ||
    input.S3_ENDPOINT ||
    'localhost'
  ).trim();

  let endPoint = 'localhost';
  let inferredUseSSL = false;
  let inferredPort: number | undefined;

  if (/^https?:\/\//i.test(endpointRaw)) {
    const parsedUrl = new URL(endpointRaw);
    endPoint = parsedUrl.hostname;
    inferredUseSSL = parsedUrl.protocol === 'https:';
    inferredPort = parsedUrl.port ? Number(parsedUrl.port) : inferredUseSSL ? 443 : 80;
  } else {
    const colonIdx = endpointRaw.lastIndexOf(':');
    if (colonIdx > 0 && /^\d+$/.test(endpointRaw.slice(colonIdx + 1))) {
      endPoint = endpointRaw.slice(0, colonIdx);
      inferredPort = Number(endpointRaw.slice(colonIdx + 1));
    } else {
      endPoint = endpointRaw;
    }
  }

  const useSSL = input.S3_USE_SSL ?? inferredUseSSL;
  const port = input.S3_PORT ?? inferredPort ?? (useSSL ? 443 : 9400);

  return {
    S3_ENDPOINT: endPoint,
    S3_PORT: port,
    S3_USE_SSL: useSSL,
    S3_ACCESS_KEY: input.S3_ACCESS_KEY || input.AWS_ACCESS_KEY_ID || 'legaladmin',
    S3_SECRET_KEY: input.S3_SECRET_KEY || input.AWS_SECRET_ACCESS_KEY || 'legaladmin123',
    S3_BUCKET: input.S3_BUCKET || input.AWS_S3_BUCKET || input.BUCKET_NAME || 'legal-judgments',
    S3_REGION: input.S3_REGION || input.AWS_REGION || 'us-east-1',
    s3ForcePathStyle: input.S3_FORCE_PATH_STYLE ?? input.AWS_S3_FORCE_PATH_STYLE ?? true,
  };
}

// The vector column is fixed at 1536 dimensions by the database migration.
// We refuse mismatched configurations rather than mixing incompatible vectors.
if (raw.EMBEDDING_PROVIDER !== 'none' && raw.EMBEDDING_DIMENSIONS !== 1536) {
  throw new Error(
    `EMBEDDING_DIMENSIONS=${raw.EMBEDDING_DIMENSIONS} is incompatible with the database vector index (1536). ` +
      'Use an embedding model that supports 1536 dimensions or update the migration and re-embed all documents.',
  );
}

if (raw.NODE_ENV === 'production' && !raw.ALLOW_DEV_PROVIDERS) {
  for (const p of [raw.LLM_PROVIDER, raw.EMBEDDING_PROVIDER]) {
    if (p === 'mock') {
      throw new Error('Mock AI providers are not allowed in production. Configure a real provider.');
    }
  }
  if (raw.APP_SECRET_ENCRYPTION_KEY === DEV_ENCRYPTION_KEY) {
    throw new Error('APP_SECRET_ENCRYPTION_KEY must be replaced with a unique 64-hex-character secret in production.');
  }
  if (raw.INTERNAL_API_KEY === DEV_INTERNAL_KEY) {
    throw new Error('INTERNAL_API_KEY must be replaced with a unique secret in production.');
  }
}

const resolvedPort = raw.PORT ?? raw.API_PORT;
const resolvedHost = raw.HOST || (raw.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const platformOrigin = (raw.APP_URL || raw.SITE_URL || '').trim().replace(/\/+$/, '');
const appOrigin = (raw.APP_ORIGIN || platformOrigin || 'http://localhost:5173').replace(/\/+$/, '');
const frontendUrl = (raw.FRONTEND_URL || platformOrigin || 'http://localhost:5173').replace(/\/+$/, '');
const apiBaseUrl = (raw.API_BASE_URL || platformOrigin || `http://localhost:${resolvedPort}`).replace(/\/+$/, '');
const corsOriginsRaw = raw.CORS_ORIGINS || platformOrigin || 'http://localhost:5173';
const cookieSecure =
  raw.COOKIE_SECURE ??
  (raw.NODE_ENV === 'production' && (frontendUrl.startsWith('https://') || apiBaseUrl.startsWith('https://')));
const s3Config = parseS3Config(raw);

export const env = {
  ...raw,
  ...s3Config,
  API_PORT: resolvedPort,
  HOST: resolvedHost,
  APP_ORIGIN: appOrigin,
  FRONTEND_URL: frontendUrl,
  API_BASE_URL: apiBaseUrl,
  CORS_ORIGINS: corsOriginsRaw,
  COOKIE_SECURE: cookieSecure,
  isProd: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
  corsOrigins: corsOriginsRaw.split(',').map((o) => o.trim()).filter(Boolean),
  maxUploadBytes: raw.MAX_UPLOAD_MB * 1024 * 1024,
  oauthRedirectBase: (raw.OAUTH_REDIRECT_BASE || apiBaseUrl).replace(/\/+$/, ''),
  twoFactorIssuer: raw.TWO_FACTOR_ISSUER || raw.APP_NAME,
};

export type Env = typeof env;
