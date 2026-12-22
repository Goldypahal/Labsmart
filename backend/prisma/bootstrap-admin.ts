import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import 'dotenv/config';
import { z } from 'zod';
import { seedRolesAndPermissions } from './roles.js';

export const bootstrapEnvSchema = z.object({
  ADMIN_EMAIL: z.string().trim().email('ADMIN_EMAIL must be a valid email address'),
  ADMIN_PASSWORD: z
    .string()
    .min(12, 'ADMIN_PASSWORD must be at least 12 characters long')
    .refine((p) => p.toLowerCase() !== 'password123', 'ADMIN_PASSWORD must not be a default password'),
  ADMIN_PHONE: z.string().trim().min(7).max(20).optional(),
});

export function parseBootstrapEnv(env: NodeJS.ProcessEnv = process.env) {
  return bootstrapEnvSchema.parse({
    ADMIN_EMAIL: env.ADMIN_EMAIL,
    ADMIN_PASSWORD: env.ADMIN_PASSWORD,
    ADMIN_PHONE: env.ADMIN_PHONE || undefined,
  });
}

function createScriptPrisma(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required.');
  }
  const pool = new pg.Pool({ connectionString });
  return new PrismaClient({ adapter: new PrismaPg(pool) });
}

async function main() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_PHONE } = parseBootstrapEnv();
  const normalizedEmail = ADMIN_EMAIL.toLowerCase();
  const prisma = createScriptPrisma();

  try {
    const roles = await seedRolesAndPermissions(prisma);

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      throw new Error(`User '${normalizedEmail}' already exists. Refusing to overwrite an existing account.`);
    }

    const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);
    await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        phoneNumber: ADMIN_PHONE ?? null,
        userRoles: {
          create: [{ roleId: roles['SUPER_ADMIN'] }],
        },
      },
    });

    console.log(`Bootstrapped roles, permissions, and initial SUPER_ADMIN account '${normalizedEmail}'.`);
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((e) => {
    console.error('Admin bootstrap failed:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
