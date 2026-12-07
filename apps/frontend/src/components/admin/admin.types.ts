export interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  role: 'USER' | 'RESEARCHER' | 'ADMIN' | 'SUPER_ADMIN';
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING' | 'DEACTIVATED';
  emailVerifiedAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  _count: { documents: number; chatSessions: number };
}

export interface AdminJobRow {
  id: string;
  documentId: string;
  documentTitle: string;
  ownerEmail: string;
  status: string;
  stage: string;
  progress: number;
  attempts: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  logCount: number;
}

export interface UsageData {
  daily: Array<{ day: string; calls: number }>;
  byKind: Array<{ kind: string; calls: number }>;
  topUsers: Array<{ userId: string | null; email: string; name: string; calls: number }>;
}

export interface AuditRow {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  createdAt: string;
  actor: { email: string; fullName: string } | null;
  metadata?: unknown;
}

export interface SettingRow {
  id: string;
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface HealthData {
  database: { ok: boolean; latencyMs: number };
  redis: { ok: boolean; latencyMs: number } | { ok: boolean };
  storage: { ok: boolean };
  queue: { ok: boolean; waiting?: number; active?: number; failed?: number };
  ai: { available: boolean; providers?: unknown };
  uptimeSeconds: number;
  memory: { rss: number; heapUsed: number };
  nodeVersion: string;
}
