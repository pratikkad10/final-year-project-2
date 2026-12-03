import '../src/config/env';
import bcrypt from 'bcryptjs';
import { PrismaClient, type Role } from '@prisma/client';
import { ROLE_PERMISSIONS } from '../src/types/auth';

const prisma = new PrismaClient();

const users: Array<{ email: string; fullName: string; password: string; role: Role }> = [
  { email: 'superadmin@legalresearch.local', fullName: 'Super Administrator', password: 'SuperAdmin@12345', role: 'SUPER_ADMIN' },
  { email: 'admin@legalresearch.local', fullName: 'Platform Administrator', password: 'Admin@12345', role: 'ADMIN' },
  { email: 'researcher@legalresearch.local', fullName: 'Adv. Meera Raghavan', password: 'Researcher@12345', role: 'RESEARCHER' },
  { email: 'demo@legalresearch.local', fullName: 'Demo User', password: 'Demo@12345', role: 'USER' },
];

async function main() {
  console.log('Seeding permissions and role mappings...');
  const permissionCodes = new Set<string>();
  for (const perms of Object.values(ROLE_PERMISSIONS)) {
    for (const p of perms) if (p !== '*') permissionCodes.add(p);
  }
  permissionCodes.add('admin:providers');
  permissionCodes.add('admin:settings');

  for (const code of permissionCodes) {
    const permission = await prisma.permission.upsert({
      where: { code },
      create: { code, description: code.replace(/[:_]/g, ' ') },
      update: {},
    });
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
      if (perms.includes(code) || perms.includes('*')) {
        await prisma.rolePermission.upsert({
          where: { role_permissionId: { role: role as Role, permissionId: permission.id } },
          create: { role: role as Role, permissionId: permission.id },
          update: {},
        });
      }
    }
  }

  console.log('Seeding organization and demo accounts...');
  const organization = await prisma.organization.upsert({
    where: { slug: 'demo-chambers' },
    create: { name: 'Demo Chambers', slug: 'demo-chambers' },
    update: {},
  });

  for (const user of users) {
    const passwordHash = await bcrypt.hash(user.password, 12);
    const created = await prisma.user.upsert({
      where: { email: user.email },
      create: {
        email: user.email,
        fullName: user.fullName,
        passwordHash,
        role: user.role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        organizationId: organization.id,
      },
      update: { role: user.role, status: 'ACTIVE', emailVerifiedAt: new Date() },
    });
    await prisma.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: organization.id, userId: created.id } },
      create: {
        organizationId: organization.id,
        userId: created.id,
        role: user.role === 'SUPER_ADMIN' || user.role === 'ADMIN' ? 'ADMIN' : 'MEMBER',
      },
      update: {},
    });
    console.log(`  - ${user.role}: ${user.email}`);
  }

  console.log('Seeding AI provider records (configuration comes from environment)...');
  const openrouter = await prisma.aIProvider.upsert({
    where: { name: 'openrouter' },
    create: {
      name: 'openrouter',
      kind: 'LLM',
      baseUrl: process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1',
      model: process.env.LLM_MODEL || null,
      enabled: true,
      health: 'UNKNOWN',
    },
    update: { baseUrl: process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1' },
  });
  await prisma.aIModelConfiguration.upsert({
    where: { providerId_kind_model: { providerId: openrouter.id, kind: 'LLM', model: process.env.LLM_MODEL || 'unconfigured' } },
    create: {
      providerId: openrouter.id,
      kind: 'LLM',
      model: process.env.LLM_MODEL || 'unconfigured',
      isDefault: true,
      enabled: Boolean(process.env.LLM_MODEL),
    },
    update: {},
  });

  await prisma.aIProvider.upsert({
    where: { name: 'deterministic-dev' },
    create: {
      name: 'deterministic-dev',
      kind: 'EMBEDDING',
      baseUrl: null,
      model: 'deterministic-dev-1536',
      enabled: process.env.NODE_ENV !== 'production',
      health: 'UNKNOWN',
    },
    update: {},
  });

  await prisma.systemSetting.upsert({
    where: { key: 'ai.context_chunks' },
    create: { key: 'ai.context_chunks', value: 12 },
    update: {},
  });
  await prisma.systemSetting.upsert({
    where: { key: 'legal.disclaimer' },
    create: {
      key: 'legal.disclaimer',
      value:
        'This platform is a legal research aid. It does not provide legal advice and every answer should be verified against the cited judgment.',
    },
    update: {},
  });

  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
