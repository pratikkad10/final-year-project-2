import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';
import { logger } from '../config/logger';
import { env } from '../config/env';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(new AppError(`Route ${req.method} ${req.originalUrl} not found`, 404, 'ROUTE_NOT_FOUND'));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let statusCode = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'An unexpected error occurred';
  let details: unknown;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    statusCode = 422;
    code = 'VALIDATION_ERROR';
    message = 'Request validation failed';
    details = err.flatten().fieldErrors;
  } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      statusCode = 409;
      code = 'DUPLICATE_RESOURCE';
      message = 'A record with these values already exists';
      details = err.meta;
    } else if (err.code === 'P2025') {
      statusCode = 404;
      code = 'NOT_FOUND';
      message = 'Record not found';
    } else {
      statusCode = 400;
      code = `DB_${err.code}`;
      message = 'Database request failed';
    }
  } else if (err instanceof SyntaxError && 'body' in err) {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Request body is not valid JSON';
  } else if (err instanceof Error && (err.message.includes('File too large') || err.name === 'MulterError')) {
    const isSize = err.message.includes('File too large') || err.message.includes('maxFileSize');
    statusCode = isSize ? 413 : 400;
    code = isSize ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR';
    message = isSize ? `File exceeds the ${env.MAX_UPLOAD_MB}MB limit` : err.message;
  }

  const requestId = (req as Request & { id?: string }).id;
  if (statusCode >= 500) {
    logger.error({ err, requestId, path: req.originalUrl }, 'Unhandled request error');
  } else {
    logger.warn({ code, requestId, path: req.originalUrl, msg: message }, 'Request rejected');
  }

  res.status(statusCode).json({
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      ...(requestId ? { requestId } : {}),
    },
  });
}
