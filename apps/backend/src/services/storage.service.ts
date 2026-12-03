import { Client } from 'minio';
import { env } from '../config/env';
import { logger } from '../config/logger';

export const s3 = new Client({
  endPoint: env.S3_ENDPOINT,
  port: env.S3_PORT,
  useSSL: env.S3_USE_SSL,
  accessKey: env.S3_ACCESS_KEY,
  secretKey: env.S3_SECRET_KEY,
  region: env.S3_REGION,
});

let bucketReady = false;

export async function ensureBucket(): Promise<void> {
  if (bucketReady) return;
  const exists = await s3.bucketExists(env.S3_BUCKET).catch((err) => {
    logger.error({ err }, 'Object storage unreachable');
    throw err;
  });
  if (!exists) {
    await s3.makeBucket(env.S3_BUCKET, env.S3_REGION);
    logger.info({ bucket: env.S3_BUCKET }, 'Created private storage bucket');
  }
  bucketReady = true;
}

export async function putObject(key: string, body: Buffer, contentType = 'application/pdf'): Promise<void> {
  await ensureBucket();
  await s3.putObject(env.S3_BUCKET, key, body, body.length, { 'Content-Type': contentType });
}

export async function getObjectBuffer(key: string): Promise<Buffer> {
  await ensureBucket();
  const stream = await s3.getObject(env.S3_BUCKET, key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

export async function removeObject(key: string): Promise<void> {
  await ensureBucket();
  await s3.removeObject(env.S3_BUCKET, key).catch((err) => {
    logger.warn({ err, key }, 'Failed to remove object');
  });
}

export async function presignedGetUrl(key: string, ttlSeconds = env.S3_SIGNED_URL_TTL_SECONDS): Promise<string> {
  await ensureBucket();
  return s3.presignedGetObject(env.S3_BUCKET, key, Math.min(ttlSeconds, 24 * 60 * 60));
}

export async function storageUsage(): Promise<{ totalObjects: number; totalBytes: number }> {
  await ensureBucket();
  let totalObjects = 0;
  let totalBytes = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = s3.listObjectsV2(env.S3_BUCKET, '', true);
    stream.on('data', (obj) => {
      totalObjects += 1;
      totalBytes += obj.size ?? 0;
    });
    stream.on('end', () => resolve());
    stream.on('error', (err) => reject(err));
  });
  return { totalObjects, totalBytes };
}

export async function storageHealthy(): Promise<boolean> {
  try {
    await ensureBucket();
    return true;
  } catch {
    return false;
  }
}
