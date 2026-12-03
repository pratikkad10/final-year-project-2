import type { NotificationType } from '@prisma/client';
import { prisma } from '../config/prisma';
import { logger } from '../config/logger';

export async function notify(
  userId: string,
  type: NotificationType,
  title: string,
  body: string,
  link?: string,
): Promise<void> {
  try {
    await prisma.notification.create({ data: { userId, type, title, body, link } });
  } catch (err) {
    logger.warn({ err, userId }, 'Failed to create notification');
  }
}
