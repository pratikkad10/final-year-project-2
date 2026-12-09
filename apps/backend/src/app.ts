import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { requestId } from './middleware/requestId';
import { errorHandler, notFoundHandler } from './middleware/error';
import { globalLimiter } from './middleware/rateLimit';
import { authRouter, REFRESH_COOKIE } from './modules/auth/auth.routes';
import { documentsRouter } from './modules/documents/documents.routes';
import { collectionsRouter, tagsRouter } from './modules/library/library.routes';
import { searchRouter } from './modules/search/search.routes';
import { chatRouter } from './modules/chat/chat.routes';
import { analysisRouter } from './modules/analysis/analysis.routes';
import { researchRouter } from './modules/research/research.routes';
import { reportsRouter } from './modules/reports/reports.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { adminRouter } from './modules/admin/admin.routes';
import { publicProjectsRouter } from './modules/public/publicProjects.routes';
import { openApiDocument } from './openapi';
import { queueHealth } from './services/queue.service';
import { storageHealthy } from './services/storage.service';
import { aiClient } from './services/aiClient.service';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as { id?: string }).id ?? 'unknown',
      autoLogging: env.isTest ? false : { ignore: (req) => req.url === '/api/health' },
    }),
  );

  const apiOrigin = /^https?:\/\//i.test(env.API_BASE_URL) ? new URL(env.API_BASE_URL).origin : null;

  app.use(
    helmet({
      contentSecurityPolicy: env.isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              workerSrc: ["'self'", 'blob:'],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
              fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
              connectSrc: apiOrigin ? ["'self'", apiOrigin] : ["'self'"],
              objectSrc: ["'none'"],
              frameAncestors: ["'self'"],
              upgradeInsecureRequests: env.COOKIE_SECURE ? [] : null,
            },
          }
        : false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.corsOrigins.includes(origin)) return callback(null, true);
        return callback(new Error(`Origin ${origin} is not allowed by CORS policy`));
      },
      credentials: true,
      exposedHeaders: ['X-Request-Id'],
    }),
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    const checks: Record<string, boolean> = {};
    try {
      await prisma.$queryRaw`SELECT 1`;
      checks.database = true;
    } catch {
      checks.database = false;
    }
    const queue = await queueHealth();
    checks.redis = queue.ok;
    checks.storage = await storageHealthy();
    try {
      await aiClient.health();
      checks.aiService = true;
    } catch {
      checks.aiService = false;
    }
    const ok = checks.database && checks.redis && checks.storage;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      checks,
      queue,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', globalLimiter);

  app.get('/api/openapi.json', (_req, res) => res.json(openApiDocument));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));

  app.use('/api/auth', authRouter);
  app.use('/api/public/projects', publicProjectsRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/collections', collectionsRouter);
  app.use('/api/tags', tagsRouter);
  app.use('/api/search', searchRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/analysis', analysisRouter);
  app.use('/api/research', researchRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/admin', adminRouter);

  if (env.SERVE_FRONTEND) {
    const frontendDistDir = path.resolve(process.cwd(), env.FRONTEND_DIST_DIR);
    const indexHtmlPath = path.join(frontendDistDir, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(
        express.static(frontendDistDir, {
          index: false,
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.mjs')) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            }
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (path.basename(filePath) === 'index.html') {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            }
          },
        }),
      );
      app.get('*', (req, res, next) => {
        if (req.path === '/api' || req.path.startsWith('/api/')) {
          next();
          return;
        }
        if (req.path.startsWith('/assets/')) {
          res.status(404).end();
          return;
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.sendFile(indexHtmlPath);
      });
    } else {
      logger.warn({ frontendDistDir }, 'SERVE_FRONTEND is enabled, but frontend index.html was not found');
    }
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export { REFRESH_COOKIE };
