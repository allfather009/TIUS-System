import { SystemSettings, UserRole } from '@/types/database';

export interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
  category: 'admin_modules' | 'operational';
  route?: string;
}

export const ROLE_TITLES: Record<string, string> = {
  SUPER_ADMIN: 'Super Administrator',
  IT_ADMIN: 'IT Support Admin',
  DEAN: 'Dean',
  VICE_DEAN: 'Vice Dean',
  HOD: 'Head of Department',
  COORDINATOR: 'Academic Coordinator',
  ACCOUNTANT: 'Finance & Payroll',
  TEACHER: 'Teacher / Faculty',
};

export function getPermissionModuleTitle(key: string): string {
  const clean = key.toLowerCase().trim();
  if (
    clean === 'can_export_payroll' ||
    clean === 'reports_analytics' ||
    clean === 'can_view_reports' ||
    clean === 'reports'
  ) {
    return 'Reports & Analytics (/admin/reports)';
  }
  if (clean === 'can_manage_roles' || clean === 'can_edit_roles' || clean === 'roles') {
    return 'Manage User Roles (/admin/roles)';
  }
  if (clean === 'can_manage_rates' || clean === 'can_edit_rates' || clean === 'rates') {
    return 'Academic Rates (/admin/rates)';
  }
  if (clean === 'can_manage_structure' || clean === 'structure') {
    return 'Academic Structure (/admin/structure)';
  }
  if (clean === 'can_manage_settings' || clean === 'settings') {
    return 'System & Currency Settings (/admin/settings)';
  }
  if (clean === 'can_audit_logs' || clean === 'can_view_audit' || clean === 'audit') {
    return 'Audit Logs (/admin/audit)';
  }
  if (clean === 'can_batch_import' || clean === 'can_import_data' || clean === 'import') {
    return 'Batch Import Data (/admin/import)';
  }
  if (clean === 'can_view_finance' || clean === 'finance') {
    return 'Payroll & Finance Portal (/finance)';
  }
  if (clean === 'can_view_payment_archive' || clean === 'archive') {
    return 'Payment Archive (/finance/archive)';
  }
  if (clean === 'can_export_csv') {
    return 'Export Payroll to CSV';
  }
  if (clean === 'can_generate_payroll_report') {
    return 'Generate Payroll Report';
  }
  if (clean === 'can_lock_cycles') {
    return 'Payroll Cycle Settings & Lockout';
  }
  if (clean === 'can_view_currency_settings') {
    return 'Currency Settings';
  }
  if (clean === 'can_manage_currency' || clean === 'can_edit_exchange_rate') {
    return 'Manage Currency & Rates';
  }
  if (clean === 'can_view_all_departments') {
    return 'View All Departments';
  }
  if (
    clean === 'can_review_dean_requests' ||
    clean === 'dean_requests' ||
    clean === 'dean_approvals' ||
    clean === 'dean'
  ) {
    return 'Dean Review & Endorsement (/dean/requests)';
  }

  const def = SYSTEM_PERMISSIONS.find((p) => p.key === key);
  if (def) {
    return def.route ? `${def.label} (${def.route})` : def.label;
  }
  return key;
}

export const SYSTEM_PERMISSIONS: PermissionDefinition[] = [
  // Admin Portal Modules
  {
    key: 'can_manage_roles',
    label: 'Manage User Roles',
    description: 'Access and manage user accounts, assign roles, and directory administration',
    category: 'admin_modules',
    route: '/admin/roles',
  },
  {
    key: 'can_manage_rates',
    label: 'Academic Rates',
    description: 'Configure and modify hourly pay rates by academic title',
    category: 'admin_modules',
    route: '/admin/rates',
  },
  {
    key: 'can_manage_structure',
    label: 'Academic Structure',
    description: 'Configure faculties, departments, and course stages',
    category: 'admin_modules',
    route: '/admin/structure',
  },
  {
    key: 'can_manage_settings',
    label: 'System & Currency Settings',
    description: 'Access global preferences, currency rates, and permission governance',
    category: 'admin_modules',
    route: '/admin/settings',
  },
  {
    key: 'can_audit_logs',
    label: 'Audit Logs',
    description: 'View chronological audit trails and administrative security actions',
    category: 'admin_modules',
    route: '/admin/audit',
  },
  {
    key: 'can_batch_import',
    label: 'Batch Import Data',
    description: 'Bulk import users, faculty records, and course catalogs from CSV',
    category: 'admin_modules',
    route: '/admin/import',
  },
  {
    key: 'can_export_payroll',
    label: 'Reports & Analytics',
    description: 'Access cross-department analytics, financial summaries, and reporting',
    category: 'admin_modules',
    route: '/admin/reports',
  },
  {
    key: 'can_view_finance',
    label: 'Payroll & Finance Portal',
    description: 'Access central extra-hours payroll calculation & disbursal portal',
    category: 'admin_modules',
    route: '/finance',
  },
  {
    key: 'can_view_payment_archive',
    label: 'Payment Archive',
    description: 'Access historical paid timesheets and payment archive records',
    category: 'admin_modules',
    route: '/finance/archive',
  },

  // Operational & General Privileges
  {
    key: 'can_export_csv',
    label: 'Export Payroll to CSV',
    description: 'Authorize exporting and downloading payroll calculation records to CSV spreadsheets',
    category: 'operational',
  },
  {
    key: 'can_generate_payroll_report',
    label: 'Generate Payroll Report',
    description: 'Generate printable financial summaries, audit slips, and executive payroll reports',
    category: 'operational',
  },
  {
    key: 'can_lock_cycles',
    label: 'Payroll Cycle Settings & Lockout',
    description: 'Configure payroll cycle boundaries and lock/unlock active payroll cycles',
    category: 'operational',
  },
  {
    key: 'can_view_currency_settings',
    label: 'Currency Settings',
    description: 'View active exchange rates and system currency conversion preferences',
    category: 'operational',
  },
  {
    key: 'can_manage_currency',
    label: 'Manage Currency & Rates',
    description: 'Authorize editing and updating central exchange rates (IQD / USD)',
    category: 'operational',
  },
  {
    key: 'can_view_all_departments',
    label: 'View All Departments',
    description: 'Cross-department visibility across requests, logs, and summaries',
    category: 'operational',
  },
  {
    key: 'can_review_dean_requests',
    label: 'Dean Requests Review & Endorsement',
    description: 'Review, endorse, or reject department extra hours submissions for governing faculty',
    category: 'operational',
    route: '/dean/requests',
  },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, Record<string, boolean>> = {
  SUPER_ADMIN: {
    can_manage_roles: true,
    can_manage_rates: true,
    can_manage_structure: true,
    can_manage_settings: true,
    can_audit_logs: true,
    can_batch_import: true,
    can_export_payroll: true,
    can_view_finance: true,
    can_view_payment_archive: true,
    can_export_csv: true,
    can_generate_payroll_report: true,
    can_view_currency_settings: true,
    can_manage_currency: true,
    can_lock_cycles: true,
    can_view_all_departments: true,
    can_review_dean_requests: true,
  },
  IT_ADMIN: {
    can_manage_roles: true,
    can_manage_rates: false,
    can_manage_structure: true,
    can_manage_settings: false,
    can_audit_logs: false,
    can_batch_import: false,
    can_export_payroll: false,
    can_view_finance: false,
    can_view_payment_archive: false,
    can_export_csv: false,
    can_generate_payroll_report: false,
    can_view_currency_settings: false,
    can_manage_currency: false,
    can_lock_cycles: false,
    can_view_all_departments: true,
    can_review_dean_requests: false,
  },
  ACCOUNTANT: {
    can_manage_roles: false,
    can_manage_rates: false,
    can_manage_structure: false,
    can_manage_settings: false,
    can_audit_logs: false,
    can_batch_import: false,
    can_export_payroll: true,
    can_view_finance: true,
    can_view_payment_archive: true,
    can_export_csv: true,
    can_generate_payroll_report: true,
    can_view_currency_settings: true,
    can_manage_currency: true,
    can_lock_cycles: true,
    can_view_all_departments: true,
    can_review_dean_requests: false,
  },
  HOD: {
    can_manage_roles: false,
    can_manage_rates: false,
    can_manage_structure: true,
    can_manage_settings: false,
    can_audit_logs: false,
    can_batch_import: false,
    can_export_payroll: false,
    can_view_finance: false,
    can_view_payment_archive: false,
    can_export_csv: false,
    can_generate_payroll_report: false,
    can_view_currency_settings: false,
    can_manage_currency: false,
    can_lock_cycles: false,
    can_view_all_departments: false,
    can_review_dean_requests: false,
  },
  COORDINATOR: {
    can_manage_roles: false,
    can_manage_rates: false,
    can_manage_structure: true,
    can_manage_settings: false,
    can_audit_logs: false,
    can_batch_import: false,
    can_export_payroll: false,
    can_view_finance: false,
    can_view_payment_archive: false,
    can_export_csv: false,
    can_generate_payroll_report: false,
    can_view_currency_settings: false,
    can_manage_currency: false,
    can_lock_cycles: false,
    can_view_all_departments: false,
    can_review_dean_requests: true,
  },
  DEAN: {
    can_manage_roles: false,
    can_manage_rates: false,
    can_manage_structure: false,
    can_manage_settings: false,
    can_audit_logs: false,
    can_batch_import: false,
    can_export_payroll: false,
    can_view_finance: false,
    can_view_payment_archive: false,
    can_export_csv: false,
    can_generate_payroll_report: false,
    can_view_currency_settings: false,
    can_manage_currency: false,
    can_lock_cycles: false,
    can_view_all_departments: false,
    can_review_dean_requests: true,
  },
  VICE_DEAN: {
    can_manage_roles: false,
    can_manage_rates: false,
    can_manage_structure: false,
    can_manage_settings: false,
    can_audit_logs: false,
    can_batch_import: false,
    can_export_payroll: false,
    can_view_finance: false,
    can_view_payment_archive: false,
    can_export_csv: false,
    can_generate_payroll_report: false,
    can_view_currency_settings: false,
    can_manage_currency: false,
    can_lock_cycles: false,
    can_view_all_departments: false,
    can_review_dean_requests: false,
  },
  TEACHER: {
    can_manage_roles: false,
    can_manage_rates: false,
    can_manage_structure: false,
    can_manage_settings: false,
    can_audit_logs: false,
    can_batch_import: false,
    can_export_payroll: false,
    can_view_finance: false,
    can_view_payment_archive: false,
    can_export_csv: false,
    can_generate_payroll_report: false,
    can_view_currency_settings: false,
    can_manage_currency: false,
    can_lock_cycles: false,
    can_view_all_departments: false,
    can_review_dean_requests: false,
  },
};

/**
 * Universal Effective Permission Resolver
 * Strict priority order:
 * 1. SUPER_ADMIN -> Always true for everything (including Simulator).
 *    HARD RULE: Portal / Role Simulator is NEVER accessible to anyone other than SUPER_ADMIN.
 * 2. User-Level Override -> If explicitly set for that specific user_id, use user override.
 * 3. Role-Level Permission -> Otherwise, check saved permissions across all held roles (single or multi-role union).
 * 4. Default Role Fallback -> System built-in default across all held roles.
 */
export function resolveEffectivePermissionForRoles(
  permissionKey: string,
  roles?: (string | null | undefined)[] | string | null,
  userOverrides?: Record<string, boolean> | null,
  rolePermissions?: Record<string, Record<string, boolean>> | null
): boolean {
  const roleList = (Array.isArray(roles) ? roles : [roles])
    .filter((r): r is string => Boolean(r && typeof r === 'string'));

  // 1. SUPER_ADMIN is always true for everything
  if (roleList.includes('SUPER_ADMIN')) {
    return true;
  }

  // HARD RULE: The Portal/Role Simulator must NEVER be toggleable or accessible to IT_ADMIN or any other role
  if (
    permissionKey === 'can_simulate_roles' ||
    permissionKey === 'simulator' ||
    permissionKey === 'role_simulator'
  ) {
    return false;
  }

  // Aliases support for backward compatibility with exact synonyms only (canonical key always checked first)
  const aliases: Record<string, string[]> = {
    can_manage_roles: ['can_manage_roles', 'can_edit_roles'],
    can_edit_roles: ['can_manage_roles', 'can_edit_roles'],
    can_manage_rates: ['can_manage_rates', 'can_edit_rates'],
    can_edit_rates: ['can_manage_rates', 'can_edit_rates'],
    can_manage_structure: ['can_manage_structure'],
    can_manage_settings: ['can_manage_settings'],
    can_audit_logs: ['can_audit_logs', 'can_view_audit'],
    can_view_audit: ['can_audit_logs', 'can_view_audit'],
    can_batch_import: ['can_batch_import', 'can_import_data'],
    can_import_data: ['can_batch_import', 'can_import_data'],
    can_export_payroll: ['can_export_payroll', 'can_view_reports'],
    can_view_reports: ['can_export_payroll', 'can_view_reports'],
    can_view_finance: ['can_view_finance'],
    can_view_payment_archive: ['can_view_payment_archive'],
    can_export_csv: ['can_export_csv'],
    can_generate_payroll_report: ['can_generate_payroll_report'],
    can_lock_cycles: ['can_lock_cycles'],
    can_view_currency_settings: ['can_view_currency_settings'],
    can_manage_currency: ['can_manage_currency', 'can_edit_exchange_rate'],
    can_edit_exchange_rate: ['can_manage_currency', 'can_edit_exchange_rate'],
    can_view_all_departments: ['can_view_all_departments'],
    can_review_dean_requests: ['can_review_dean_requests', 'can_review_dean', 'dean_approvals'],
    can_review_dean: ['can_review_dean_requests', 'can_review_dean', 'dean_approvals'],
    dean_approvals: ['can_review_dean_requests', 'can_review_dean', 'dean_approvals'],
  };

  const keysToCheck = aliases[permissionKey] || [permissionKey];

  // 2. User-Level Override (Individual User)
  if (userOverrides) {
    for (const k of keysToCheck) {
      if (typeof userOverrides[k] === 'boolean') {
        return userOverrides[k];
      }
    }
  }

  // 3 & 4. Evaluate Role-Level Permissions & Defaults across all held roles (union OR)
  for (const r of roleList) {
    // Check explicit saved role permissions first
    let matchedInSaved = false;
    if (rolePermissions && rolePermissions[r]) {
      for (const k of keysToCheck) {
        if (typeof rolePermissions[r][k] === 'boolean') {
          matchedInSaved = true;
          if (rolePermissions[r][k] === true) {
            return true;
          }
          break;
        }
      }
    }

    // Fallback to built-in default permissions for this role if not overridden at role level
    if (!matchedInSaved && (r as UserRole) in DEFAULT_ROLE_PERMISSIONS) {
      const defaults = DEFAULT_ROLE_PERMISSIONS[r as UserRole];
      for (const k of keysToCheck) {
        if (typeof defaults[k] === 'boolean') {
          if (defaults[k] === true) {
            return true;
          }
          break;
        }
      }
    }
  }

  return false;
}

export function resolveEffectivePermission(
  permissionKey: string,
  role?: string | string[] | null,
  userOverrides?: Record<string, boolean> | null,
  rolePermissions?: Record<string, Record<string, boolean>> | null
): boolean {
  return resolveEffectivePermissionForRoles(permissionKey, role, userOverrides, rolePermissions);
}

export async function getSystemSettings(): Promise<SystemSettings> {
  if (typeof window === 'undefined') {
    return {
      id: 1,
      base_currency: 'IQD',
      exchange_rate: 150000,
      role_permissions: DEFAULT_ROLE_PERMISSIONS,
    };
  }

  try {
    const res = await fetch('/api/system-settings', { cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        return json.data;
      }
    }
  } catch (err) {
    console.error('Error fetching system settings:', err);
  }
  return {
    id: 1,
    base_currency: 'IQD',
    exchange_rate: 150000,
    role_permissions: DEFAULT_ROLE_PERMISSIONS,
  };
}

export async function updateSystemSettings(settings: Partial<SystemSettings>): Promise<boolean> {
  try {
    const res = await fetch('/api/system-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      console.error('Failed to update system settings:', errJson.error || res.statusText);
      return false;
    }
    const json = await res.json();

    // Immediately clear/synchronize any client-side cached exchange rates
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('tius_exchange_rate');
        localStorage.removeItem('tius_system_settings');
        localStorage.removeItem('tius_currency_settings');
        if (settings.exchange_rate !== undefined) {
          localStorage.setItem('tius_exchange_rate', String(settings.exchange_rate));
        }
        window.dispatchEvent(new CustomEvent('tius_currency_settings_updated', { detail: settings }));
      } catch {}
    }

    return Boolean(json.success);
  } catch (err) {
    console.error('Error updating system settings:', err);
    return false;
  }
}

export async function getRolePermissions(): Promise<Record<string, Record<string, boolean>>> {
  const settings = await getSystemSettings();
  return settings.role_permissions || DEFAULT_ROLE_PERMISSIONS;
}

export async function updateRolePermissions(
  role: UserRole,
  permissions: Record<string, boolean>
): Promise<boolean> {
  try {
    const current = await getSystemSettings();
    const existingRolePerms = current.role_permissions || DEFAULT_ROLE_PERMISSIONS;
    const updatedRolePerms = {
      ...existingRolePerms,
      [role]: {
        ...(existingRolePerms[role] || DEFAULT_ROLE_PERMISSIONS[role] || {}),
        ...permissions,
      },
    };

    const res = await fetch('/api/system-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role,
        role_permissions: updatedRolePerms,
      }),
    });
    if (!res.ok) return false;
    const json = await res.json();
    return Boolean(json.success);
  } catch (err) {
    console.error('Error saving role permissions:', err);
    return false;
  }
}

/**
 * Universal Permission Check: Can this user view currency & exchange rates?
 */
export function checkCanViewCurrency(
  userRole?: string | string[] | null,
  customPerms?: Record<string, boolean> | null,
  isSuperAdmin?: boolean,
  rolePerms?: Record<string, Record<string, boolean>> | null
): boolean {
  if (isSuperAdmin) return true;
  return resolveEffectivePermission('can_view_currency_settings', userRole, customPerms, rolePerms);
}

/**
 * Universal Permission Check: Can this user edit/save system currency exchange rates?
 */
export function checkCanEditCurrency(
  userRole?: string | string[] | null,
  customPerms?: Record<string, boolean> | null,
  isSuperAdmin?: boolean,
  rolePerms?: Record<string, Record<string, boolean>> | null
): boolean {
  if (isSuperAdmin) return true;
  return resolveEffectivePermission('can_manage_currency', userRole, customPerms, rolePerms);
}

/**
 * Universal Permission Check: Can this user manage payroll cycle settings & lockout?
 */
export function checkCanManageCycles(
  userRole?: string | string[] | null,
  customPerms?: Record<string, boolean> | null,
  isSuperAdmin?: boolean,
  rolePerms?: Record<string, Record<string, boolean>> | null
): boolean {
  if (isSuperAdmin) return true;
  return resolveEffectivePermission('can_lock_cycles', userRole, customPerms, rolePerms);
}
