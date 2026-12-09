import { beforeEach, describe, expect, it, vi } from 'vitest';

const researchProjectFindUnique = vi.fn();
const researchProjectFindFirst = vi.fn();
const researchProjectUpdate = vi.fn();
const researchProjectMemberUpsert = vi.fn();
const researchProjectMemberFindUnique = vi.fn();
const researchProjectInviteFindUnique = vi.fn();
const researchProjectInviteUpdate = vi.fn();
const userFindUnique = vi.fn();
const notificationCreate = vi.fn();
const prismaTransaction = vi.fn(async (ops: unknown[]) => Promise.all(ops as Promise<unknown>[]));

vi.mock('../../../config/prisma', () => ({
  prisma: {
    researchProject: {
      findUnique: (...args: unknown[]) => researchProjectFindUnique(...args),
      findFirst: (...args: unknown[]) => researchProjectFindFirst(...args),
      update: (...args: unknown[]) => researchProjectUpdate(...args),
    },
    researchProjectMember: {
      upsert: (...args: unknown[]) => researchProjectMemberUpsert(...args),
      findUnique: (...args: unknown[]) => researchProjectMemberFindUnique(...args),
    },
    researchProjectInvite: {
      findUnique: (...args: unknown[]) => researchProjectInviteFindUnique(...args),
      update: (...args: unknown[]) => researchProjectInviteUpdate(...args),
    },
    user: {
      findUnique: (...args: unknown[]) => userFindUnique(...args),
    },
    notification: {
      create: (...args: unknown[]) => notificationCreate(...args),
    },
    $transaction: (ops: unknown[]) => prismaTransaction(ops),
  },
}));

vi.mock('../../../services/email.service', () => ({
  appLink: (p: string) => `http://localhost:5173${p}`,
  sendProjectInviteEmail: vi.fn(async () => ({ delivered: true })),
}));

vi.mock('../../../services/storage.service', () => ({
  getObjectBuffer: vi.fn(),
}));

import {
  acceptProjectInviteByToken,
  assertProjectAccess,
  buildPublicShareCookieName,
  hasMinimumProjectRole,
  resolvePublicProjectBySlug,
  signPublicShareCookie,
  verifyPublicShareCookie,
} from '../share.service';

describe('research project sharing & RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enforces project role hierarchy strictly', () => {
    expect(hasMinimumProjectRole('OWNER', 'EDITOR')).toBe(true);
    expect(hasMinimumProjectRole('EDITOR', 'EDITOR')).toBe(true);
    expect(hasMinimumProjectRole('EDITOR', 'OWNER')).toBe(false);
    expect(hasMinimumProjectRole('REVIEWER', 'VIEWER')).toBe(true);
    expect(hasMinimumProjectRole('REVIEWER', 'EDITOR')).toBe(false);
    expect(hasMinimumProjectRole('VIEWER', 'REVIEWER')).toBe(false);
  });

  it('signs and verifies PIN share cookies scoped to project and slug', () => {
    const slug = 'public-case-slug-token-123456';
    const token = signPublicShareCookie('proj-1', slug);

    expect(buildPublicShareCookieName(slug)).toMatch(/^cc_share_[a-f0-9]{16}$/);
    expect(verifyPublicShareCookie(token, 'proj-1', slug)).toBe(true);
    expect(verifyPublicShareCookie(token, 'proj-2', slug)).toBe(false);
    expect(verifyPublicShareCookie(token, 'proj-1', 'other-slug')).toBe(false);
    expect(verifyPublicShareCookie('tampered', 'proj-1', slug)).toBe(false);
  });

  it('resolves assertProjectAccess for owner, collaborator, insufficient role, and non-members', async () => {
    researchProjectFindUnique.mockResolvedValue({
      id: 'proj-1',
      ownerId: 'owner-1',
      name: 'Bail Precedents',
      owner: { id: 'owner-1', fullName: 'Adv. Owner', email: 'owner@firm.in' },
      members: [{ id: 'mem-1', role: 'REVIEWER' }],
    });

    const reviewer = await assertProjectAccess('user-2', 'proj-1', 'REVIEWER');
    expect(reviewer.role).toBe('REVIEWER');

    await expect(assertProjectAccess('user-2', 'proj-1', 'EDITOR')).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });

    researchProjectFindUnique.mockResolvedValue({
      id: 'proj-1',
      ownerId: 'owner-1',
      name: 'Bail Precedents',
      owner: { id: 'owner-1', fullName: 'Adv. Owner', email: 'owner@firm.in' },
      members: [],
    });
    const owner = await assertProjectAccess('owner-1', 'proj-1', 'OWNER');
    expect(owner.role).toBe('OWNER');

    await expect(assertProjectAccess('stranger', 'proj-1', 'VIEWER')).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  });

  it('enforces DISABLED, expiry, and PIN lock on public project links', async () => {
    researchProjectFindUnique.mockResolvedValue({
      id: 'proj-1',
      name: 'Confidential Dossier',
      publicAccess: 'DISABLED',
      publicExpiresAt: null,
      owner: { fullName: 'Senior Counsel' },
    });
    await expect(resolvePublicProjectBySlug('slug-1234567890')).rejects.toMatchObject({ statusCode: 404 });

    researchProjectFindUnique.mockResolvedValue({
      id: 'proj-1',
      name: 'Expired Dossier',
      publicAccess: 'LINK',
      publicExpiresAt: new Date(Date.now() - 60_000),
      owner: { fullName: 'Senior Counsel' },
    });
    await expect(resolvePublicProjectBySlug('slug-1234567890')).rejects.toMatchObject({
      statusCode: 410,
      code: 'SHARE_EXPIRED',
    });

    researchProjectFindUnique.mockResolvedValue({
      id: 'proj-1',
      name: 'Protected Dossier',
      publicAccess: 'LINK_WITH_PIN',
      publicExpiresAt: null,
      owner: { fullName: 'Senior Counsel' },
    });
    const locked = await resolvePublicProjectBySlug('slug-1234567890');
    expect(locked.locked).toBe(true);
    expect('citations' in locked).toBe(false);

    const cookie = signPublicShareCookie('proj-1', 'slug-1234567890');
    const unlocked = await resolvePublicProjectBySlug('slug-1234567890', cookie);
    expect(unlocked.locked).toBe(false);
  });

  it('validates email match before claiming an invitation and notifies owner upon acceptance', async () => {
    userFindUnique.mockResolvedValue({
      id: 'user-other',
      email: 'wrong@firm.in',
      fullName: 'Other User',
    });
    researchProjectInviteFindUnique.mockResolvedValue({
      id: 'inv-1',
      projectId: 'proj-1',
      email: 'partner@firm.in',
      role: 'EDITOR',
      invitedById: 'owner-1',
      expiresAt: new Date(Date.now() + 60_000),
      acceptedAt: null,
      revokedAt: null,
      project: { id: 'proj-1', name: 'Bail Dossier', ownerId: 'owner-1' },
    });

    await expect(acceptProjectInviteByToken('user-other', 'raw-token-1234567890')).rejects.toMatchObject({
      statusCode: 403,
    });

    userFindUnique.mockResolvedValue({
      id: 'user-partner',
      email: 'partner@firm.in',
      fullName: 'Partner Counsel',
    });
    researchProjectMemberUpsert.mockResolvedValue({});
    researchProjectInviteUpdate.mockResolvedValue({});
    notificationCreate.mockResolvedValue({});

    const joined = await acceptProjectInviteByToken('user-partner', 'raw-token-1234567890');
    expect(joined).toEqual({ projectId: 'proj-1', projectName: 'Bail Dossier', role: 'EDITOR' });
    expect(prismaTransaction).toHaveBeenCalledTimes(1);
    expect(researchProjectMemberUpsert).toHaveBeenCalled();
    expect(notificationCreate).toHaveBeenCalled();
  });
});
