import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import 'dotenv/config';
import { seedRolesAndPermissions } from './roles.js';

function createScriptPrisma(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required.');
  }
  const pool = new pg.Pool({ connectionString });
  return new PrismaClient({ adapter: new PrismaPg(pool) });
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed E2E users in production.');
  }

  const techEmail = process.env.E2E_TECH_EMAIL || 'e2e-tech@example.com';
  const techPassword = process.env.E2E_TECH_PASSWORD || 'E2eTechStrongPassword_2026!';
  const supEmail = process.env.E2E_SUP_EMAIL || 'e2e-supervisor@example.com';
  const supPassword = process.env.E2E_SUP_PASSWORD || 'E2eSupStrongPassword_2026!';

  const prisma = createScriptPrisma();
  try {
    const roles = await seedRolesAndPermissions(prisma);

    for (const [email, password, roleName] of [
      [techEmail, techPassword, 'LAB_TECHNICIAN'],
      [supEmail, supPassword, 'LAB_SUPERVISOR'],
    ] as const) {
      const passwordHash = await bcrypt.hash(password, 10);
      const user = await prisma.user.upsert({
        where: { email },
        update: { passwordHash, status: 'ACTIVE' },
        create: { email, passwordHash, status: 'ACTIVE' },
      });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: roles[roleName] } },
        update: {},
        create: { userId: user.id, roleId: roles[roleName] },
      });
    }

    console.log('Seeded E2E LAB_TECHNICIAN and LAB_SUPERVISOR accounts.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('E2E user seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
