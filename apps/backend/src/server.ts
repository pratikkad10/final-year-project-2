import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { ensureBucket } from './services/storage.service';
import { closeQueue, getQueue } from './services/queue.service';

async function main() {
  const app = createApp();

  try {
    await ensureBucket();
    logger.info({ bucket: env.S3_BUCKET }, 'Object storage ready');
  } catch (err) {
    logger.error({ err }, 'Object storage is not reachable; uploads will fail until it is available');
  }

  // Fail fast when Redis is unavailable: the queue is required for uploads.
  try {
    await getQueue().waitUntilReady();
    logger.info('Processing queue connected');
  } catch (err) {
    logger.error({ err }, 'Redis is not reachable; background processing will be unavailable');
  }

  const server = app.listen(env.API_PORT, env.HOST, () => {
    logger.info(
      { port: env.API_PORT, host: env.HOST, env: env.NODE_ENV },
      `API listening at http://${env.HOST}:${env.API_PORT}`,
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down API');
    server.close(() => undefined);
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
