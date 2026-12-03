import { env } from '../config/env';
import { logger } from '../config/logger';
import { prisma } from '../config/prisma';
import { createProcessingWorker, recoverStaleJobs } from './processing.worker';
import { closeQueue, getQueue } from '../services/queue.service';

async function main() {
  logger.info({ concurrency: env.PROCESSING_CONCURRENCY }, 'Starting document processing worker');

  await getQueue().waitUntilReady();
  const recovered = await recoverStaleJobs();
  if (recovered > 0) logger.warn({ recovered }, 'Marked interrupted documents as failed');

  const worker = createProcessingWorker();

  const cleanup = async () => {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [tokens, searches] = await Promise.all([
      prisma.refreshToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: cutoff } }] },
      }),
      prisma.searchQuery.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) } } }),
    ]);
    logger.info({ tokens: tokens.count, searches: searches.count }, 'Scheduled cleanup complete');
  };

  await cleanup().catch((err) => logger.warn({ err }, 'Cleanup failed'));
  const interval = setInterval(() => {
    void cleanup().catch((err) => logger.warn({ err }, 'Cleanup failed'));
  }, 6 * 60 * 60 * 1000);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down worker');
    clearInterval(interval);
    await worker.close();
    await closeQueue();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
