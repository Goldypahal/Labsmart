/**
 * Central RBAC role groups and permission matrix for LabSmart backend routes.
 */
export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  HOSPITAL_ADMIN: 'HOSPITAL_ADMIN',
  LAB_ADMIN: 'LAB_ADMIN',
  LAB_SUPERVISOR: 'LAB_SUPERVISOR',
  LAB_TECHNICIAN: 'LAB_TECHNICIAN',
  DOCTOR: 'DOCTOR',
  NURSE: 'NURSE',
  RECEPTIONIST: 'RECEPTIONIST',
  PATIENT: 'PATIENT',
  BILLING: 'BILLING',
} as const;

export const LAB_STAFF_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.LAB_ADMIN,
  ROLES.LAB_SUPERVISOR,
  ROLES.LAB_TECHNICIAN,
  ROLES.RECEPTIONIST,
] as const;

export const ADMIN_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.HOSPITAL_ADMIN,
  ROLES.LAB_ADMIN,
] as const;

export const PATIENT_LIST_ROLES = [
  ...LAB_STAFF_ROLES,
  ROLES.HOSPITAL_ADMIN,
  ROLES.DOCTOR,
] as const;

export const PATIENT_READ_ROLES = [
  ...PATIENT_LIST_ROLES,
  ROLES.PATIENT,
] as const;

export const ORDER_READ_ROLES = [
  ...LAB_STAFF_ROLES,
  ROLES.DOCTOR,
  ROLES.PATIENT,
] as const;

export const ORDER_STATUS_UPDATE_ROLES = [...LAB_STAFF_ROLES] as const;

export const PRESCRIPTION_CREATE_ROLES = [ROLES.DOCTOR] as const;
export const PRESCRIPTION_READ_ROLES = [...LAB_STAFF_ROLES, ROLES.DOCTOR, ROLES.PATIENT] as const;
export const PRESCRIPTION_UPDATE_ROLES = [ROLES.DOCTOR, ROLES.SUPER_ADMIN] as const;

export const REVIEW_MODERATE_ROLES = [...ADMIN_ROLES] as const;

export const PATHOLOGIST_ROLES = [
  ROLES.LAB_SUPERVISOR,
  ROLES.SUPER_ADMIN,
] as const;

export function hasAnyRole(userRoles: string[] | undefined, allowed: readonly string[]): boolean {
  if (!userRoles || userRoles.length === 0) return false;
  return allowed.some((r) => userRoles.includes(r));
}
