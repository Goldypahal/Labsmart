import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { Gender, PrismaClient, SpecimenType } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import 'dotenv/config';
import { seedRolesAndPermissions } from './roles.js';

export function assertNotProduction(nodeEnv: string | undefined = process.env.NODE_ENV): void {
  if (nodeEnv === 'production') {
    throw new Error('Refusing to run development seed when NODE_ENV=production. Use `npm run prisma:bootstrap` instead.');
  }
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
  assertNotProduction();
  console.log('Starting Labsmart development database seed...');
  const prisma = createScriptPrisma();
  try {
    await runSeed(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function runSeed(prisma: PrismaClient) {

  // 1. Roles & Permissions
  const roles = await seedRolesAndPermissions(prisma);

  // 2. Facility & Departments
  const facility = await prisma.facility.upsert({
    where: { code: 'PCH-BLR-01' },
    update: {},
    create: {
      name: 'Pahal Central Hospital & Diagnostic Institute',
      code: 'PCH-BLR-01',
      type: 'HOSPITAL',
      address: '100 Feet Ring Road, Indiranagar',
      city: 'Bengaluru',
      phone: '+91 80 2500 0000',
      nablLicense: 'NABL-MC-2026-9081',
    },
  });

  const deptNames = [
    { name: 'Hematology', code: 'HEM' },
    { name: 'Clinical Biochemistry', code: 'BIO' },
    { name: 'Microbiology & Serology', code: 'MIC' },
    { name: 'Histopathology & Cytology', code: 'PATH' },
    { name: 'Internal Medicine', code: 'MED' },
  ];

  const departments: Record<string, string> = {};
  for (const d of deptNames) {
    const dept = await prisma.department.upsert({
      where: { facilityId_code: { facilityId: facility.id, code: d.code } },
      update: {},
      create: { ...d, facilityId: facility.id },
    });
    departments[d.code] = dept.id;
  }

  // 3. Test Catalog (unverified dev seed values — must be reviewed by a pathologist before clinical use)
  await prisma.testCatalog.upsert({
    where: { code: 'CBC' },
    update: {},
    create: {
      code: 'CBC',
      name: 'Complete Blood Count (CBC) with Differential',
      category: 'Hematology',
      specimenType: SpecimenType.WHOLE_BLOOD,
      tubeColor: 'Lavender EDTA Tube',
      fastingRequired: false,
      tatHours: 4,
      basePrice: 350,
      parameters: {
        create: [
          {
            name: 'Hemoglobin',
            unit: 'g/dL',
            criticalLow: 7.0,
            criticalHigh: 20.0,
            orderIndex: 1,
            referenceRanges: {
              create: [
                { lowerLimit: 13.0, upperLimit: 17.0, gender: Gender.MALE, description: '[UNVERIFIED - dev seed] Adult Male' },
                { lowerLimit: 12.0, upperLimit: 15.5, gender: Gender.FEMALE, description: '[UNVERIFIED - dev seed] Adult Female' },
              ],
            },
          },
          {
            name: 'Total Leukocyte Count (WBC)',
            unit: '/uL',
            criticalLow: 2000,
            criticalHigh: 30000,
            orderIndex: 2,
            referenceRanges: {
              create: [{ lowerLimit: 4000, upperLimit: 11000, description: '[UNVERIFIED - dev seed] Adult' }],
            },
          },
          {
            name: 'Platelet Count',
            unit: '/uL',
            criticalLow: 50000,
            criticalHigh: 800000,
            orderIndex: 3,
            referenceRanges: {
              create: [{ lowerLimit: 150000, upperLimit: 450000, description: '[UNVERIFIED - dev seed] Adult' }],
            },
          },
        ],
      },
    },
  });

  await prisma.testCatalog.upsert({
    where: { code: 'LIPID' },
    update: {},
    create: {
      code: 'LIPID',
      name: 'Comprehensive Lipid Profile Panel',
      category: 'Biochemistry',
      specimenType: SpecimenType.SERUM,
      tubeColor: 'Yellow SST Tube',
      fastingRequired: true,
      tatHours: 4,
      basePrice: 550,
      parameters: {
        create: [
          {
            name: 'Total Cholesterol',
            unit: 'mg/dL',
            orderIndex: 1,
            referenceRanges: { create: [{ lowerLimit: 125, upperLimit: 200, description: '[UNVERIFIED - dev seed] Desirable' }] },
          },
          {
            name: 'Triglycerides',
            unit: 'mg/dL',
            criticalHigh: 500,
            orderIndex: 2,
            referenceRanges: { create: [{ lowerLimit: 50, upperLimit: 150, description: '[UNVERIFIED - dev seed] Normal' }] },
          },
          {
            name: 'HDL Cholesterol',
            unit: 'mg/dL',
            orderIndex: 3,
            referenceRanges: { create: [{ lowerLimit: 40, upperLimit: 60, description: '[UNVERIFIED - dev seed] Protective' }] },
          },
          {
            name: 'LDL Cholesterol',
            unit: 'mg/dL',
            orderIndex: 4,
            referenceRanges: { create: [{ lowerLimit: 0, upperLimit: 100, description: '[UNVERIFIED - dev seed] Optimal' }] },
          },
        ],
      },
    },
  });

  // 4. Development Accounts (never used in production)
  const devPassword = process.env.DEV_SEED_PASSWORD || 'password123';
  const defaultPasswordHash = await bcrypt.hash(devPassword, 12);

  await prisma.user.upsert({
    where: { email: 'doctor@diagconnect.com' },
    update: {},
    create: {
      email: 'doctor@diagconnect.com',
      passwordHash: defaultPasswordHash,
      phoneNumber: '+91 98765 00001',
      userRoles: { create: [{ roleId: roles['DOCTOR'] }] },
      doctorProfile: {
        create: {
          licenseNumber: 'KMC-2015-8890',
          qualification: 'MBBS, MD (General Medicine)',
          specialization: 'Internal Medicine & Diagnostic Triage',
          bio: 'Seeded development clinician account.',
          departments: {
            create: [{ departmentId: departments['MED'] }],
          },
        },
      },
    },
  });

  await prisma.user.upsert({
    where: { email: 'lab@diagconnect.com' },
    update: {},
    create: {
      email: 'lab@diagconnect.com',
      passwordHash: defaultPasswordHash,
      phoneNumber: '+91 98765 00002',
      userRoles: {
        create: [{ roleId: roles['LAB_ADMIN'] }, { roleId: roles['LAB_SUPERVISOR'] }],
      },
      staffProfile: {
        create: {
          employeeId: 'EMP-LAB-01',
          designation: 'Laboratory Director & Chief Pathologist',
          departmentId: departments['PATH'],
        },
      },
    },
  });

  await prisma.user.upsert({
    where: { email: 'patient@diagconnect.com' },
    update: {},
    create: {
      email: 'patient@diagconnect.com',
      passwordHash: defaultPasswordHash,
      phoneNumber: '+91 98765 43210',
      userRoles: { create: [{ roleId: roles['PATIENT'] }] },
      patientProfile: {
        create: {
          mrn: 'MRN-2026-001',
          abhaId: '91-4829-1029-4820',
          firstName: 'Test',
          lastName: 'Patient One',
          dateOfBirth: new Date('1981-05-14'),
          gender: Gender.MALE,
          bloodGroup: 'O+',
          allergies: ['Penicillin', 'Sulfa Drugs'],
          chronicConditions: ['Type 2 Diabetes (Controlled)', 'Hypertension'],
          address: 'Development Test Address 1',
        },
      },
    },
  });

  await prisma.user.upsert({
    where: { email: 'patient2@example.com' },
    update: {},
    create: {
      email: 'patient2@example.com',
      passwordHash: defaultPasswordHash,
      phoneNumber: '+91 91234 56789',
      userRoles: { create: [{ roleId: roles['PATIENT'] }] },
      patientProfile: {
        create: {
          mrn: 'MRN-2026-002',
          abhaId: '91-8849-2910-3321',
          firstName: 'Test',
          lastName: 'Patient Two',
          dateOfBirth: new Date('1992-08-22'),
          gender: Gender.FEMALE,
          bloodGroup: 'B+',
          allergies: [],
          chronicConditions: ['Subclinical Hypothyroidism'],
          address: 'Development Test Address 2',
        },
      },
    },
  });

  await prisma.user.upsert({
    where: { email: 'admin@diagconnect.com' },
    update: {},
    create: {
      email: 'admin@diagconnect.com',
      passwordHash: defaultPasswordHash,
      phoneNumber: '+91 98765 00099',
      userRoles: { create: [{ roleId: roles['HOSPITAL_ADMIN'] }, { roleId: roles['SUPER_ADMIN'] }] },
    },
  });

  console.log('Labsmart development database seeding completed.');
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((e) => {
    console.error('Seeding failed:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
