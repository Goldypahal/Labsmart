import type { PrismaClient } from '@prisma/client';

export const SYSTEM_ROLES = [
  { name: 'SUPER_ADMIN', description: 'Full system and root infrastructure administration' },
  { name: 'HOSPITAL_ADMIN', description: 'Hospital departmental and staff administration' },
  { name: 'LAB_ADMIN', description: 'Laboratory operations, analyzers, and dispatch manager' },
  { name: 'LAB_SUPERVISOR', description: 'Senior pathologist and quality review manager' },
  { name: 'LAB_TECHNICIAN', description: 'Medical laboratory technologist (sample accession & technical entry)' },
  { name: 'DOCTOR', description: 'Authorized medical clinician (prescriptions, orders, consults)' },
  { name: 'NURSE', description: 'Ward and phlebotomy support staff' },
  { name: 'RECEPTIONIST', description: 'Front-desk patient intake and appointment booking' },
  { name: 'PATIENT', description: 'Registered healthcare consumer' },
  { name: 'BILLING', description: 'Finance, accounts, and insurance processing officer' },
] as const;

export const SYSTEM_PERMISSIONS = [
  { slug: 'patients:read', name: 'View Patient Profiles', category: 'Patient' },
  { slug: 'patients:create', name: 'Register Patient Profile', category: 'Patient' },
  { slug: 'patients:update', name: 'Update Patient Profile', category: 'Patient' },
  { slug: 'orders:read', name: 'View Diagnostic Orders', category: 'Orders' },
  { slug: 'orders:create', name: 'Prescribe & Create Orders', category: 'Orders' },
  { slug: 'orders:update', name: 'Update Orders Status', category: 'Orders' },
  { slug: 'samples:collect', name: 'Phlebotomy Sample Collection', category: 'LIMS' },
  { slug: 'samples:receive', name: 'Accession & Receive Samples', category: 'LIMS' },
  { slug: 'samples:process', name: 'Analyze Specimens', category: 'LIMS' },
  { slug: 'results:enter', name: 'Technical Result Entry', category: 'LIMS' },
  { slug: 'results:verify', name: 'Pathologist Verification', category: 'LIMS' },
  { slug: 'results:release', name: 'Authorize & Release Reports', category: 'LIMS' },
  { slug: 'results:amend', name: 'Request Result Amendment', category: 'LIMS' },
  { slug: 'reports:read', name: 'View Released Reports', category: 'Reports' },
  { slug: 'reports:download', name: 'Download PDF Reports', category: 'Reports' },
  { slug: 'billing:read', name: 'View Invoices & Billing', category: 'Billing' },
  { slug: 'billing:create', name: 'Generate Invoices', category: 'Billing' },
  { slug: 'billing:pay', name: 'Record Payments', category: 'Billing' },
  { slug: 'users:manage', name: 'Manage Staff Accounts', category: 'Admin' },
  { slug: 'audit:read', name: 'Inspect Audit Logs', category: 'Security' },
] as const;

export async function seedRolesAndPermissions(client: PrismaClient): Promise<Record<string, string>> {
  const roles: Record<string, string> = {};
  for (const r of SYSTEM_ROLES) {
    const role = await client.role.upsert({
      where: { name: r.name },
      update: {},
      create: { name: r.name, description: r.description },
    });
    roles[r.name] = role.id;
  }

  for (const p of SYSTEM_PERMISSIONS) {
    await client.permission.upsert({
      where: { slug: p.slug },
      update: {},
      create: { slug: p.slug, name: p.name, category: p.category },
    });
  }

  return roles;
}
