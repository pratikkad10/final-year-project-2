import type { Role } from '@prisma/client';
import type { Request } from 'express';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: Role;
  sid: string;
  typ: 'access';
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  emailVerified: boolean;
  sessionId: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export const ROLE_PERMISSIONS: Record<Role, string[]> = {
  USER: [
    'documents:read',
    'documents:write',
    'documents:delete',
    'chat:use',
    'research:use',
    'analysis:use',
    'reports:export',
    'search:use',
  ],
  RESEARCHER: [
    'documents:read',
    'documents:write',
    'documents:delete',
    'chat:use',
    'research:use',
    'analysis:use',
    'reports:export',
    'search:use',
    'documents:bulk',
    'research:share',
  ],
  ADMIN: [
    'documents:read',
    'documents:write',
    'documents:delete',
    'chat:use',
    'research:use',
    'analysis:use',
    'reports:export',
    'search:use',
    'documents:bulk',
    'research:share',
    'admin:access',
    'admin:users',
    'admin:jobs',
    'admin:usage',
    'admin:audit',
    'admin:providers',
  ],
  SUPER_ADMIN: ['*'],
};

export const ROLE_RANK: Record<Role, number> = {
  USER: 1,
  RESEARCHER: 2,
  ADMIN: 3,
  SUPER_ADMIN: 4,
};

export function permissionsForRole(role: Role): string[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function hasPermission(role: Role, permission: string): boolean {
  const perms = permissionsForRole(role);
  return perms.includes('*') || perms.includes(permission);
}

export function isAdminRole(role: Role): boolean {
  return role === 'ADMIN' || role === 'SUPER_ADMIN';
}
