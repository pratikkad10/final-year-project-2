import { logger } from '../config/logger';
import { prisma } from '../config/prisma';
import { startBackgroundWorker } from './processing.worker';
import { closeQueue, getQueue } from '../services/queue.service';

async function main() {
  await getQueue().waitUntilReady();
  const handle = await startBackgroundWorker();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down worker');
    await handle.stop();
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
