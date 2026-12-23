export const LAB_STAFF_ROLES = [
  'SUPER_ADMIN',
  'LAB_ADMIN',
  'LAB_SUPERVISOR',
  'LAB_TECHNICIAN',
  'RECEPTIONIST',
];

export const PATHOLOGIST_ROLES = ['SUPER_ADMIN', 'LAB_SUPERVISOR'];

export function getUserRoles(user) {
  if (!user) return [];
  if (Array.isArray(user.roles) && user.roles.length > 0) return user.roles;
  return user.role ? [user.role] : [];
}

export function isLabStaff(user) {
  const roles = getUserRoles(user);
  return roles.some((r) => LAB_STAFF_ROLES.includes(r));
}

export function isPathologist(user) {
  const roles = getUserRoles(user);
  return roles.some((r) => PATHOLOGIST_ROLES.includes(r));
}
