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

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().default('Legal Research Assistant'),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('127.0.0.1'),
  API_BASE_URL: z.string().default('http://localhost:4000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  APP_SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'APP_SECRET_ENCRYPTION_KEY must be 64 hex characters (32 bytes)')
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  COOKIE_DOMAIN: z.string().optional().default(''),
  COOKIE_SECURE: bool(false),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  MICROSOFT_CLIENT_ID: z.string().default(''),
  MICROSOFT_CLIENT_SECRET: z.string().default(''),
  MICROSOFT_TENANT: z.string().default('common'),
  // Public origin that serves /api/auth/oauth/<provider>/callback. Defaults to API_BASE_URL.
  OAUTH_REDIRECT_BASE: z.string().default(''),
  TWO_FACTOR_ISSUER: z.string().default(''),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  REDIS_URL: z.string().default('redis://localhost:6391'),
  QUEUE_PREFIX: z.string().default('lra'),
  S3_ENDPOINT: z.string().default('localhost'),
  S3_PORT: z.coerce.number().int().default(9400),
  S3_USE_SSL: bool(false),
  S3_ACCESS_KEY: z.string().default('legaladmin'),
  S3_SECRET_KEY: z.string().default('legaladmin123'),
  S3_BUCKET: z.string().default('legal-judgments'),
  S3_REGION: z.string().default('us-east-1'),
  S3_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  INTERNAL_API_KEY: z.string().min(8).default('dev-internal-service-key-change-me'),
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
}

export const env = {
  ...raw,
  isProd: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
  corsOrigins: raw.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
  maxUploadBytes: raw.MAX_UPLOAD_MB * 1024 * 1024,
  oauthRedirectBase: (raw.OAUTH_REDIRECT_BASE || raw.API_BASE_URL).replace(/\/+$/, ''),
  twoFactorIssuer: raw.TWO_FACTOR_ISSUER || raw.APP_NAME,
};

export type Env = typeof env;
