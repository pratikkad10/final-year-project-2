import { Queue, QueueEvents } from 'bullmq';
import IORedis, { type RedisOptions } from 'ioredis';
import { env } from '../config/env';
import { logger } from '../config/logger';

export const PROCESSING_QUEUE = 'document-processing';

export function redisConnectionOptions(): RedisOptions {
  const url = new URL(env.REDIS_URL);
  const useTls = url.protocol === 'rediss:';
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.pathname && url.pathname.length > 1 ? { db: Number(url.pathname.slice(1)) } : {}),
    ...(useTls ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}

let queue: Queue | null = null;
let queueEvents: QueueEvents | null = null;

export function getQueue(): Queue {
  if (!queue) {
    queue = new Queue(PROCESSING_QUEUE, {
      connection: redisConnectionOptions(),
      prefix: `{${env.QUEUE_PREFIX}}`,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { age: 24 * 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
      },
    });
    queue.on('error', (err) => {
      logger.warn({ err }, 'Processing queue Redis error');
    });
  }
  return queue;
}

export function getQueueEvents(): QueueEvents {
  if (!queueEvents) {
    queueEvents = new QueueEvents(PROCESSING_QUEUE, {
      connection: redisConnectionOptions(),
      prefix: `{${env.QUEUE_PREFIX}}`,
    });
    queueEvents.on('error', (err) => {
      logger.warn({ err }, 'QueueEvents Redis error');
    });
  }
  return queueEvents;
}

export async function enqueueProcessing(documentId: string, processingJobId: string): Promise<string> {
  const job = await getQueue().add(
    'process-document',
    { documentId, processingJobId },
    { jobId: `doc:${documentId}:${processingJobId}` },
  );
  return String(job.id);
}

export async function cancelProcessing(bullJobId: string | null, documentId: string): Promise<boolean> {
  const q = getQueue();
  if (bullJobId) {
    const job = await q.getJob(bullJobId);
    if (job) {
      const state = await job.getState();
      if (state === 'waiting' || state === 'delayed' || state === 'prioritized') {
        await job.remove();
        return true;
      }
      if (state === 'active') {
        // Cooperative cancellation: the worker checks this flag between stages.
        await job.updateData({ ...job.data, cancelRequested: true });
        return true;
      }
    }
  }
  // Fallback: cancel any waiting job for the document.
  const pending = await q.getJobs(['waiting', 'delayed']);
  for (const job of pending) {
    if (job.data?.documentId === documentId) {
      await job.remove();
      return true;
    }
  }
  return false;
}

export async function queueHealth(): Promise<{ ok: boolean; waiting: number; active: number; failed: number }> {
  try {
    const q = getQueue();
    const counts = await Promise.race([
      q.getJobCounts('waiting', 'active', 'failed'),
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('Redis health timeout')), 3000)),
    ]);
    return {
      ok: true,
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      failed: counts.failed ?? 0,
    };
  } catch {
    return { ok: false, waiting: 0, active: 0, failed: 0 };
  }
}

export function createRedisClient(): IORedis {
  return new IORedis(redisConnectionOptions());
}

export async function closeQueue(): Promise<void> {
  await queue?.close();
  await queueEvents?.close();
  queue = null;
  queueEvents = null;
}
