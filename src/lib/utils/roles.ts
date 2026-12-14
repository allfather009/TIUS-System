import { UserRole, VALID_ROLES } from '@/types/database';

export interface RoleAwareUser {
  role?: UserRole | string | null;
  roles?: (UserRole | string)[] | null;
  managed_faculty_id?: string | null;
  managed_department_ids?: string[] | null;
}

const ROLE_PRIORITY: readonly UserRole[] = [
  'SUPER_ADMIN',
  'IT_ADMIN',
  'COORDINATOR',
  'DEAN',
  'HOD',
  'VICE_DEAN',
  'ACCOUNTANT',
  'TEACHER',
] as const;

/**
 * Resolves all active roles held by a user, supporting single-role users,
 * explicit multi-role `roles` arrays, and derived dual Dean + HoD authority
 * from leadership links (`managed_faculty_id` + `managed_department_ids`).
 */
export function getEffectiveRoles(user?: RoleAwareUser | null): UserRole[] {
  if (!user) return [];

  const found = new Set<UserRole>();

  if (user.role && VALID_ROLES.has(user.role)) {
    found.add(user.role as UserRole);
  }

  if (Array.isArray(user.roles)) {
    for (const r of user.roles) {
      if (r && VALID_ROLES.has(r)) {
        found.add(r as UserRole);
      }
    }
  }

  const isDedicatedAdminRole =
    found.has('SUPER_ADMIN') || found.has('IT_ADMIN') || found.has('ACCOUNTANT');

  if (!isDedicatedAdminRole) {
    if (user.managed_faculty_id) {
      found.add('DEAN');
    }
    if (Array.isArray(user.managed_department_ids) && user.managed_department_ids.length > 0) {
      found.add('HOD');
    }
  }

  // Sort deterministically by priority order
  return ROLE_PRIORITY.filter((r) => found.has(r));
}

export function hasRole(user: RoleAwareUser | null | undefined, targetRole: UserRole): boolean {
  return getEffectiveRoles(user).includes(targetRole);
}

export function hasAnyRole(
  user: RoleAwareUser | null | undefined,
  targetRoles: readonly UserRole[]
): boolean {
  const held = getEffectiveRoles(user);
  return targetRoles.some((r) => held.includes(r));
}

export function isHodUser(user?: RoleAwareUser | null): boolean {
  return hasRole(user, 'HOD');
}

export function isDeanUser(user?: RoleAwareUser | null): boolean {
  return hasRole(user, 'DEAN');
}

export function isDualDeanHod(user?: RoleAwareUser | null): boolean {
  const held = getEffectiveRoles(user);
  return held.includes('DEAN') && held.includes('HOD');
}

/**
 * Picks canonical single enum value for the legacy `users.role` column
 * while preserving multi-role capabilities in `users.roles`.
 */
export function resolveCanonicalPrimaryRole(roles: (UserRole | string)[]): UserRole {
  const valid = roles.filter((r): r is UserRole => Boolean(r && VALID_ROLES.has(r)));
  for (const r of ROLE_PRIORITY) {
    if (valid.includes(r)) return r;
  }
  return 'TEACHER';
}

export function normalizeRolesArray(
  primaryRole?: UserRole | string | null,
  explicitRoles?: (UserRole | string)[] | null
): UserRole[] {
  const set = new Set<UserRole>();
  if (Array.isArray(explicitRoles) && explicitRoles.length > 0) {
    for (const r of explicitRoles) {
      if (r && VALID_ROLES.has(r)) set.add(r as UserRole);
    }
  }
  if (primaryRole && VALID_ROLES.has(primaryRole) && set.size === 0) {
    set.add(primaryRole as UserRole);
  }
  return ROLE_PRIORITY.filter((r) => set.has(r));
}

export function getDefaultPortalForRoles(roles: (UserRole | string)[]): string {
  if (roles.includes('SUPER_ADMIN') || roles.includes('IT_ADMIN')) return '/admin/roles';
  if (roles.includes('COORDINATOR')) return '/coordinator';
  if (roles.includes('DEAN')) return '/dean/requests';
  if (roles.includes('HOD')) return '/hod';
  if (roles.includes('ACCOUNTANT')) return '/finance';
  if (roles.includes('VICE_DEAN') || roles.includes('TEACHER')) return '/teacher';
  return '/login';
}

export function formatRoleLabel(role: UserRole | string): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'Super Admin';
    case 'IT_ADMIN':
      return 'IT Support Admin';
    case 'COORDINATOR':
      return 'Academic Coordinator';
    case 'DEAN':
      return 'Dean';
    case 'VICE_DEAN':
      return 'Vice Dean';
    case 'HOD':
      return 'Head of Department';
    case 'ACCOUNTANT':
      return 'Finance & Payroll';
    case 'TEACHER':
      return 'Teacher';
    default:
      return String(role);
  }
}

export function formatRolesSummaryLabel(user?: RoleAwareUser | null): string {
  const held = getEffectiveRoles(user);
  if (held.includes('DEAN') && held.includes('HOD')) {
    return 'Dean & HoD';
  }
  if (held.length > 0) {
    return formatRoleLabel(held[0]);
  }
  return '';
}
