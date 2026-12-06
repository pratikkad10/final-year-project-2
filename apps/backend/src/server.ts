import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { ensureBucket } from './services/storage.service';
import { closeQueue, getQueue } from './services/queue.service';
import { startBackgroundWorker, type BackgroundWorkerHandle } from './workers/processing.worker';

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      timer.unref();
    }),
  ]);
}

async function main() {
  const app = createApp();
  let workerHandle: BackgroundWorkerHandle | null = null;

  const server = app.listen(env.API_PORT, env.HOST, () => {
    logger.info(
      { port: env.API_PORT, host: env.HOST, env: env.NODE_ENV, serveFrontend: env.SERVE_FRONTEND },
      `API listening at http://${env.HOST}:${env.API_PORT}`,
    );
  });

  try {
    await withTimeout(ensureBucket(), 8000, 'Object storage startup check');
    logger.info({ bucket: env.S3_BUCKET }, 'Object storage ready');
  } catch (err) {
    logger.error({ err }, 'Object storage is not reachable yet; uploads will fail until it is available');
  }

  try {
    await withTimeout(getQueue().waitUntilReady(), 8000, 'Redis startup check');
    logger.info('Processing queue connected');
  } catch (err) {
    logger.error({ err }, 'Redis is not reachable yet; background processing will be unavailable until connected');
  }

  if (env.RUN_WORKER_IN_PROCESS) {
    try {
      workerHandle = await startBackgroundWorker();
    } catch (err) {
      logger.error({ err }, 'Failed to start in-process processing worker');
    }
  }

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down API');
    server.close(() => undefined);
    await workerHandle?.stop().catch(() => undefined);
    await closeQueue().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start API');
  process.exit(1);
});
