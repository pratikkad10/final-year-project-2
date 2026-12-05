import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role } from '@prisma/client';
import { prisma } from '../config/prisma';
import { verifyAccessToken } from '../services/token.service';
import { AppError, ForbiddenError, UnauthorizedError } from '../utils/errors';
import { hasPermission, isAdminRole, type AuthenticatedRequest } from '../types/auth';

export const authenticate: RequestHandler = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing bearer token');
    }
    const payload = verifyAccessToken(header.slice(7).trim());
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        emailVerifiedAt: true,
        deletedAt: true,
      },
    });
    if (!user || user.deletedAt) throw new UnauthorizedError('Account not found');
    if (user.status !== 'ACTIVE') throw new ForbiddenError('Account is not active');

    (req as AuthenticatedRequest).user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      emailVerified: Boolean(user.emailVerifiedAt),
      sessionId: payload.sid,
    };
    next();
  } catch (err) {
    next(err);
  }
};

export const requireVerified: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  const user = (req as AuthenticatedRequest).user;
  if (!user) return next(new UnauthorizedError());
  if (!user.emailVerified) {
    return next(
      new AppError(
        'Please verify your email address before accessing your workspace.',
        403,
        'EMAIL_NOT_VERIFIED',
      ),
    );
  }
  return next();
};

export function authorize(...roles: Role[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = (req as AuthenticatedRequest).user;
    if (!user) return next(new UnauthorizedError());
    if (roles.length > 0 && !roles.includes(user.role)) {
      return next(new ForbiddenError());
    }
    return next();
  };
}

export function requireAdmin(): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = (req as AuthenticatedRequest).user;
    if (!user) return next(new UnauthorizedError());
    if (!isAdminRole(user.role)) return next(new ForbiddenError('Administrator access required'));
    return next();
  };
}

export function can(permission: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = (req as AuthenticatedRequest).user;
    if (!user) return next(new UnauthorizedError());
    if (!hasPermission(user.role, permission)) {
      return next(new ForbiddenError(`Missing permission: ${permission}`));
    }
    return next();
  };
}

export function currentUser(req: Request) {
  const user = (req as AuthenticatedRequest).user;
  if (!user) throw new UnauthorizedError();
  return user;
}
