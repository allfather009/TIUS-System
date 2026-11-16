import { createClient } from '@/lib/supabase/client';
import { Department, UniversityUser, UserRole, EmploymentType, DashboardMetrics, TeacherPortalData, EMPTY_TEACHER_PORTAL_DATA } from '@/types/database';
import { getPayrollSettings } from './payrollSettingsService';
import { getSystemSettings } from './systemSettingsService';
import { getAcademicRates, getRateForTitle, getRateIqdForTitle } from './rateService';
import { recordAuditLog, resolveClientActor } from './auditService';

const STORAGE_USERS_KEY = 'tius_local_users_v2';

export async function getDepartments(): Promise<Department[]> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('departments')
      .select('id, name, code, faculty_id, faculties(name)')
      .order('name');

    if (!error && data) {
      return data.map((d: any) => ({
        ...d,
        faculty: d.faculties?.name || 'Other Departments'
      })) as Department[];
    }
  } catch (err) {
    console.warn('Supabase departments query error:', err);
  }

  return [];
}

export async function getUsers(): Promise<UniversityUser[]> {
  const depts = await getDepartments();
  const deptMap = new Map(depts.map((d) => [d.id, d]));

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('users')
      .select('*, department:departments(*)')
      .order('created_at', { ascending: false });

    if (!error && data) {
      const mapped = data.map((u: Record<string, unknown>) => ({
        ...u,
        department: u.department || (u.department_id ? deptMap.get(u.department_id as string) : null),
      })) as UniversityUser[];
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(mapped));
        } catch { /* ignore */ }
      }
      return mapped;
    }
  } catch (err) {
    console.warn('Supabase users query error:', err);
  }

  return [];
}

export async function updateUserRole(
  userId: string,
  role: UserRole,
  departmentId?: string | null,
  academicTitle?: string | null,
  hourlyRate?: number | null,
  departmentIds?: string[] | null,
  departmentNames?: string[] | null,
  managedDepartmentIds?: string[] | null,
  maxWeeklyHours?: number | null,
  actor?: { id?: string | null; name?: string; role?: string; email?: string | null },
  managedFacultyId?: string | null
): Promise<{ success: boolean; error?: string; user?: UniversityUser }> {
  try {
    const supabase = createClient();

    // Resolve primary department_id: if departmentIds is provided, default to first department
    let resolvedDeptId =
      departmentId !== undefined
        ? departmentId
        : departmentIds && departmentIds.length > 0
          ? departmentIds[0]
          : null;

    // Enforce 2-department limit for HoD and clear managed_department_ids for non-HoD
    let resolvedManagedIds: string[] = [];
    if (role === 'HOD') {
      const rawManaged =
        managedDepartmentIds !== undefined && managedDepartmentIds !== null
          ? managedDepartmentIds
          : departmentIds && departmentIds.length > 0
            ? departmentIds
            : resolvedDeptId
              ? [resolvedDeptId]
              : [];
      resolvedManagedIds = rawManaged.slice(0, 2);
      if (!resolvedDeptId && resolvedManagedIds.length > 0) {
        resolvedDeptId = resolvedManagedIds[0];
      }
    } else {
      resolvedManagedIds = [];
    }

    // 1. Fetch current row (old_values) before updating
    const { data: oldUser } = await supabase
      .from('users')
      .select('*, department:departments(*)')
      .eq('id', userId)
      .maybeSingle();

    const updatePayload: Record<string, unknown> = {
      role,
      department_id: resolvedDeptId,
      managed_department_ids: resolvedManagedIds,
      updated_at: new Date().toISOString(),
    };

    if (role === 'DEAN') {
      if (managedFacultyId !== undefined) {
        updatePayload.managed_faculty_id = managedFacultyId;
      }
    } else {
      updatePayload.managed_faculty_id = null;
    }

    if (role === 'HOD') {
      updatePayload.department_ids = resolvedManagedIds;
    } else if (departmentIds !== undefined) {
      updatePayload.department_ids = resolvedDeptId ? [resolvedDeptId] : [];
    }

    if (departmentNames !== undefined) {
      updatePayload.departments = departmentNames || [];
    }

    if (academicTitle !== undefined) {
      updatePayload.academic_title = academicTitle;
    }
    if (hourlyRate !== undefined && hourlyRate !== null) {
      updatePayload.hourly_rate = hourlyRate;
    }
    if (maxWeeklyHours !== undefined) {
      updatePayload.max_weekly_hours = maxWeeklyHours != null ? Number(maxWeeklyHours) : 8.0;
    }

    const { data, error } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', userId)
      .select('*, department:departments(*)')
      .maybeSingle();

    if (!error && data) {
      // Sync faculties.dean_user_id
      if (role === 'DEAN' && managedFacultyId) {
        await supabase.from('faculties').update({ dean_user_id: userId }).eq('id', managedFacultyId);
      }
      // update local mirror
      updateLocalUser(data as UniversityUser);

      // Compute exact diff summary
      const diffParts: string[] = [];
      if (oldUser && oldUser.role !== role) {
        diffParts.push(`Role: ${oldUser.role} → ${role}`);
      }
      if (
        maxWeeklyHours !== undefined &&
        oldUser &&
        Number(oldUser.max_weekly_hours ?? 8) !== Number(maxWeeklyHours)
      ) {
        diffParts.push(`Cap: ${oldUser.max_weekly_hours ?? 8}h → ${maxWeeklyHours}h/wk`);
      }
      if (
        academicTitle !== undefined &&
        oldUser &&
        (oldUser.academic_title || 'None') !== (academicTitle || 'None')
      ) {
        diffParts.push(`Title: ${oldUser.academic_title || 'None'} → ${academicTitle || 'None'}`);
      }
      if (
        hourlyRate !== undefined &&
        hourlyRate !== null &&
        oldUser &&
        Number(oldUser.hourly_rate ?? 0) !== Number(hourlyRate)
      ) {
        diffParts.push(`Rate: $${oldUser.hourly_rate ?? 0} → $${hourlyRate}/hr`);
      }
      if (departmentId !== undefined && oldUser && oldUser.department_id !== resolvedDeptId) {
        diffParts.push(
          `Dept: ${oldUser.department?.name || oldUser.department_id || 'None'} → ${resolvedDeptId || 'None'}`
        );
      }

      const diffSummary =
        diffParts.length > 0
          ? diffParts.join(' | ')
          : `Role: ${role} | Cap: ${maxWeeklyHours ?? data.max_weekly_hours ?? 8}h/wk`;

      // Record governance update to audit trail with real logged-in actor
      const resolvedActor = resolveClientActor(actor);
      recordAuditLog({
        action_type: 'USER_GOVERNANCE_UPDATED',
        action: 'USER_GOVERNANCE_UPDATED',
        category: 'GOVERNANCE',
        entity_type: 'user',
        entity_id: userId,
        actor_id: resolvedActor.id,
        actor_name: resolvedActor.name,
        actor_email: resolvedActor.email,
        actor_role: resolvedActor.role,
        target_label: data.name,
        summary: diffSummary,
        old_values: {
          role: oldUser?.role,
          max_weekly_hours: oldUser?.max_weekly_hours,
          academic_title: oldUser?.academic_title,
          department_id: oldUser?.department_id,
          hourly_rate: oldUser?.hourly_rate,
        },
        new_values: {
          role: data.role,
          max_weekly_hours: data.max_weekly_hours,
          academic_title: data.academic_title,
          department_id: data.department_id,
          hourly_rate: data.hourly_rate,
        },
        details: {
          target_name: data.name,
          target_email: data.email,
          change_summary: diffSummary,
        },
      });

      return { success: true, user: data as UniversityUser };
    }
  } catch (err) {
    console.warn('Supabase update failed, updating local state:', err);
  }

  // Update in localStorage
  if (typeof window !== 'undefined') {
    const currentUsers = await getUsers();
    const depts = await getDepartments();
    let resolvedDeptId =
      departmentId !== undefined
        ? departmentId
        : departmentIds && departmentIds.length > 0
          ? departmentIds[0]
          : null;

    let resolvedManagedIds: string[] = [];
    if (role === 'HOD') {
      const rawManaged =
        managedDepartmentIds !== undefined && managedDepartmentIds !== null
          ? managedDepartmentIds
          : departmentIds && departmentIds.length > 0
            ? departmentIds
            : resolvedDeptId
              ? [resolvedDeptId]
              : [];
      resolvedManagedIds = rawManaged.slice(0, 2);
      if (!resolvedDeptId && resolvedManagedIds.length > 0) {
        resolvedDeptId = resolvedManagedIds[0];
      }
    }

    const targetDept = resolvedDeptId ? depts.find((d) => d.id === resolvedDeptId) : null;

    const updated: UniversityUser[] = currentUsers.map((u) => {
      if (u.id === userId) {
        return {
          ...u,
          role,
          department_id: resolvedDeptId,
          managed_department_ids: resolvedManagedIds,
          department_ids: role === 'HOD' ? resolvedManagedIds : (resolvedDeptId ? [resolvedDeptId] : []),
          departments: departmentNames !== undefined ? (departmentNames || []) : (u.departments || []),
          department: resolvedDeptId !== undefined ? targetDept : u.department,
          academic_title: academicTitle !== undefined ? (academicTitle || null) : (u.academic_title ?? null),
          hourly_rate: (hourlyRate !== undefined && hourlyRate !== null) ? hourlyRate : u.hourly_rate,
          max_weekly_hours: maxWeeklyHours !== undefined ? (maxWeeklyHours != null ? Number(maxWeeklyHours) : 8.0) : u.max_weekly_hours,
          updated_at: new Date().toISOString(),
        };
      }
      return u;
    });

    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(updated));
    const found = updated.find((u) => u.id === userId);
    return { success: true, user: found };
  }

  return { success: false, error: 'Failed to update user' };
}

export async function updateUserPermissions(
  userId: string,
  customPermissions: Record<string, boolean>
): Promise<{ success: boolean; error?: string; user?: UniversityUser }> {
  try {
    // 1. Try admin API route first to bypass client RLS
    try {
      const res = await fetch('/api/user-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, custom_permissions: customPermissions }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          updateLocalUser(json.data as UniversityUser);
          return { success: true, user: json.data as UniversityUser };
        }
      }
    } catch {
      // Continue to direct client fallback
    }

    // 2. Direct client fallback
    const supabase = createClient();
    const { data, error } = await supabase
      .from('users')
      .update({ custom_permissions: customPermissions, updated_at: new Date().toISOString() })
      .eq('id', userId)
      .select('*, department:departments(*)');

    if (error) {
      console.warn('Supabase update error:', error);
      return { success: false, error: error.message || 'Supabase update failed.' };
    }

    const targetUser = (data && data.length > 0 ? data[0] : null) as UniversityUser | null;
    if (targetUser) {
      updateLocalUser(targetUser);
      const resolvedActor = resolveClientActor();
      recordAuditLog({
        action_type: 'PERMISSIONS_UPDATED',
        action: 'PERMISSIONS_UPDATED',
        category: 'GOVERNANCE',
        entity_type: 'user',
        entity_id: userId,
        actor_id: resolvedActor.id,
        actor_name: resolvedActor.name,
        actor_email: resolvedActor.email,
        actor_role: resolvedActor.role,
        target_label: targetUser.name,
        summary: `Updated custom permissions for ${targetUser.name}`,
        old_values: {},
        new_values: { custom_permissions: customPermissions },
      });
      return { success: true, user: targetUser };
    }
    return { success: false, error: 'Update failed: Row Level Security blocked the update or user ID not found.' };
  } catch (err: any) {
    console.error('Supabase permissions update exception:', err);
    return { success: false, error: err?.message || 'An unexpected error occurred.' };
  }
}

export async function createSingleUser(
  userData: Omit<UniversityUser, 'id' | 'department'>
): Promise<{ success: boolean; user?: UniversityUser; error?: string }> {
  const newId = crypto.randomUUID();
  const now = new Date().toISOString();

  const newUser: UniversityUser = {
    ...userData,
    id: newId,
    hourly_rate: userData.hourly_rate || 35.0,
    is_active: userData.is_active ?? true,
    created_at: now,
    updated_at: now,
  };

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('users')
      .insert([newUser])
      .select('*, department:departments(*)')
      .maybeSingle();

    if (!error && data) {
      updateLocalUser(data as UniversityUser);
      const resolvedActor = resolveClientActor();
      recordAuditLog({
        action_type: 'USER_CREATED',
        action: 'USER_CREATED',
        category: 'GOVERNANCE',
        entity_type: 'user',
        entity_id: data.id,
        actor_id: resolvedActor.id,
        actor_name: resolvedActor.name,
        actor_email: resolvedActor.email,
        actor_role: resolvedActor.role,
        target_label: data.name,
        summary: `Created staff user account for ${data.name} (${data.role})`,
        old_values: {},
        new_values: {
          role: data.role,
          name: data.name,
          email: data.email,
          academic_title: data.academic_title,
          hourly_rate: data.hourly_rate,
        },
      });
      return { success: true, user: data as UniversityUser };
    }
  } catch (err) {
    console.warn('Supabase insert failed, saving to local store:', err);
  }

  // Save to local storage
  if (typeof window !== 'undefined') {
    const current = await getUsers();
    const depts = await getDepartments();
    const dept = newUser.department_id ? depts.find((d) => d.id === newUser.department_id) : null;
    const itemToSave = { ...newUser, department: dept };
    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify([itemToSave, ...current]));
    return { success: true, user: itemToSave };
  }

  return { success: false, error: 'Could not create user' };
}

export async function deleteUser(userId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createClient();
    const { data: targetUser } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    const { error } = await supabase.from('users').delete().eq('id', userId);

    if (!error) {
      if (typeof window !== 'undefined') {
        const current = await getUsers();
        localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(current.filter((u) => u.id !== userId)));
      }
      const resolvedActor = resolveClientActor();
      recordAuditLog({
        action_type: 'USER_DELETED',
        action: 'USER_DELETED',
        category: 'GOVERNANCE',
        entity_type: 'user',
        entity_id: userId,
        actor_id: resolvedActor.id,
        actor_name: resolvedActor.name,
        actor_email: resolvedActor.email,
        actor_role: resolvedActor.role,
        target_label: targetUser?.name || 'Staff User',
        summary: `Deleted user account for ${targetUser?.name || 'user'} (${targetUser?.role || 'User'})`,
        old_values: targetUser || {},
        new_values: {},
      });
      return { success: true };
    }
  } catch (err) {
    console.warn('Supabase delete failed:', err);
  }

  // Update in localStorage fallback
  if (typeof window !== 'undefined') {
    const current = await getUsers();
    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(current.filter((u) => u.id !== userId)));
    return { success: true };
  }

  return { success: false, error: 'Failed to delete user' };
}

export type BulkImportRow = {
  name: string;
  email: string;
  department_name?: string;
  faculty_name?: string;
  employment_type?: string;
  academic_title?: string;
  staff_id?: string;
  role?: string;
  is_active?: boolean;
};

export async function bulkImportUsers(
  rows: BulkImportRow[]
): Promise<{ success: boolean; importedCount: number; errors: string[] }> {
  const depts = await getDepartments();
  const rates = await getAcademicRates();
  const existingUsers = await getUsers();
  const existingByEmail = new Map(existingUsers.map((u) => [u.email.toLowerCase().trim(), u]));

  const errors: string[] = [];
  const recordsToInsert: UniversityUser[] = [];

  for (const row of rows) {
    if (!row.email || !row.name) {
      continue;
    }

    const cleanEmail = row.email.trim().toLowerCase();
    const existing = existingByEmail.get(cleanEmail);

    // Normalize and match department
    let matchedDept: Department | null = null;
    const rawDept = (row.department_name || '').trim();
    if (rawDept) {
      // 1. Direct match on name or code
      matchedDept = depts.find(
        (d) =>
          d.name.toLowerCase() === rawDept.toLowerCase() ||
          (d.code && d.code.toLowerCase() === rawDept.toLowerCase())
      ) || null;

      // 2. Normalized match (strip "Department", "Dept", "Unit", extra spaces)
      if (!matchedDept) {
        const norm = rawDept
          .toLowerCase()
          .replace(/\bdepartment\b/gi, '')
          .replace(/\bdept\b/gi, '')
          .replace(/\bunit\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim();

        matchedDept = depts.find((d) => {
          const dNorm = d.name
            .toLowerCase()
            .replace(/\bdepartment\b/gi, '')
            .replace(/\bdept\b/gi, '')
            .replace(/\bunit\b/gi, '')
            .replace(/\s+/g, ' ')
            .trim();
          return dNorm === norm;
        }) || null;

        // 3. Known department aliases
        if (!matchedDept) {
          if (norm.includes('architect')) {
            matchedDept = depts.find((d) => d.name.toLowerCase().includes('architect')) || null;
          } else if (norm.includes('information technology') && !norm.includes('service')) {
            matchedDept = depts.find((d) => d.name.toLowerCase().includes('information technology')) || null;
          } else if (norm.includes('medical') && norm.includes('analysis')) {
            matchedDept = depts.find((d) => d.name.toLowerCase().includes('medical analysis')) || null;
          }
        }
      }
    }

    // Role mapping
    let role: UserRole = existing?.role || 'TEACHER';
    const roleStr = (row.role || '').toUpperCase();
    const jobStr = (row.academic_title || '').toUpperCase();
    if (roleStr === 'SUPER_ADMIN' || roleStr.includes('SUPER')) role = 'SUPER_ADMIN';
    else if (roleStr === 'IT_ADMIN' || roleStr.includes('IT_ADMIN') || roleStr.includes('IT SUPPORT') || roleStr.includes('IT ADMIN')) role = 'IT_ADMIN';
    else if (roleStr === 'COORDINATOR' || roleStr.includes('COORD')) role = 'COORDINATOR';
    else if (roleStr === 'HOD' || roleStr.includes('HEAD') || jobStr.includes('HEAD OF DEPARTMENT')) role = 'HOD';
    else if (roleStr === 'DEAN' || (roleStr.includes('DEAN') && !roleStr.includes('VICE'))) role = 'DEAN';
    else if (roleStr === 'VICE_DEAN' || roleStr.includes('VICE DEAN') || roleStr.includes('VICE_DEAN')) role = 'VICE_DEAN';
    else if (roleStr === 'ACCOUNTANT' || roleStr.includes('FINANCE')) role = 'ACCOUNTANT';
    else if (roleStr === 'TEACHER') role = 'TEACHER';

    // Employment type
    let empType: EmploymentType = existing?.employment_type || 'PART_TIME';
    const empStr = (row.employment_type || '').toUpperCase();
    if (empStr.includes('FULL')) empType = 'FULL_TIME';
    else if (empStr.includes('PART')) empType = 'PART_TIME';

    // Academic title & hourly rate
    const academicTitle = row.academic_title?.trim() || existing?.academic_title || 'Lecturer';
    const hourlyRate = (existing?.hourly_rate && existing.hourly_rate > 0)
      ? existing.hourly_rate
      : getRateForTitle(academicTitle, rates);

    // Active status
    const isActive = row.is_active !== undefined ? row.is_active : (existing?.is_active ?? true);

    const record: UniversityUser = {
      id: existing ? existing.id : crypto.randomUUID(),
      name: row.name.trim(),
      email: cleanEmail,
      academic_title: academicTitle,
      role,
      department_id: matchedDept ? matchedDept.id : (existing?.department_id || null),
      employment_type: empType,
      hourly_rate: hourlyRate,
      staff_id: row.staff_id?.trim() || existing?.staff_id || `TIU-${Math.floor(1000 + Math.random() * 9000)}`,
      is_active: isActive,
      created_at: existing?.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
      custom_permissions: existing?.custom_permissions || {},
    };

    recordsToInsert.push(record);
  }

  if (recordsToInsert.length === 0) {
    return { success: false, importedCount: 0, errors };
  }

  // Attempt Supabase batch upsert
  try {
    const supabase = createClient();
    const chunkSize = 100;
    for (let i = 0; i < recordsToInsert.length; i += chunkSize) {
      const chunk = recordsToInsert.slice(i, i + chunkSize);
      const { error } = await supabase
        .from('users')
        .upsert(chunk, { onConflict: 'email' });
      if (error) {
        console.warn('Supabase bulk upsert error for chunk:', error);
        errors.push(`Chunk notice: ${error.message}`);
      }
    }

    // Sync local storage
    const current = await getUsers();
    const emailMap = new Map(recordsToInsert.map((r) => [r.email, r]));
    const merged = [
      ...recordsToInsert,
      ...current.filter((c) => !emailMap.has(c.email)),
    ];
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(merged));
    }
    return { success: true, importedCount: recordsToInsert.length, errors };
  } catch (err: unknown) {
    console.warn('Supabase bulk upsert exception, saving locally:', err);
    errors.push(err instanceof Error ? err.message : 'Database error');
  }

  // Fallback to localStorage
  if (typeof window !== 'undefined') {
    const current = await getUsers();
    const emailMap = new Map(recordsToInsert.map((r) => [r.email, r]));
    const merged = [
      ...recordsToInsert,
      ...current.filter((c) => !emailMap.has(c.email)),
    ];
    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(merged));
  }

  return { success: true, importedCount: recordsToInsert.length, errors };
}

function updateLocalUser(user: UniversityUser) {
  if (typeof window === 'undefined') return;
  try {
    const stored = localStorage.getItem(STORAGE_USERS_KEY);
    if (!stored) return;
    const users: UniversityUser[] = JSON.parse(stored);
    const idx = users.findIndex((u) => u.id === user.id || u.email === user.email);
    if (idx >= 0) {
      users[idx] = { ...users[idx], ...user };
    } else {
      users.unshift(user);
    }
    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(users));
  } catch (e) {
    console.error(e);
  }
}

export const EMPTY_DASHBOARD_METRICS: DashboardMetrics = {
  totalHours: 0,
  hoursCap: 250,
  hoursPercentage: 0,
  estimatedCostUSD: 0,
  estimatedCostIQD: 0,
  baseCurrency: 'IQD',
  exchangeRate: 1500,
  disbursedPercentage: 0,
  pendingApprovalsCount: 0,
  pendingDepartmentsCount: 0,
  totalUsersCount: 0,
  hodCount: 0,
  coordinatorCount: 0,
  accountantCount: 0,
  teacherCount: 0,
};

export interface UniversityKpiResult {
  totalHours: number;
  estimatedCostUSD: number;
  estimatedCostIQD: number;
  exchangeRate: number;
  baseCurrency: 'USD' | 'IQD';
  approvedCount: number;
}

export function getMetrics(
  users: UniversityUser[],
  sys?: { exchangeRate: number; baseCurrency?: 'USD' | 'IQD' },
  kpis?: { totalHours?: number; estimatedCostUSD?: number; estimatedCostIQD?: number }
): DashboardMetrics {
  const staff = users.filter((u) => u.role !== 'SUPER_ADMIN');
  const coordinators = staff.filter((u) => u.role === 'COORDINATOR').length;
  const hods = staff.filter((u) => u.role === 'HOD').length;
  const accountants = staff.filter((u) => u.role === 'ACCOUNTANT').length;
  const teachers = staff.filter((u) => u.role === 'TEACHER').length;

  return {
    ...EMPTY_DASHBOARD_METRICS,
    totalUsersCount: staff.length,
    coordinatorCount: coordinators,
    hodCount: hods,
    accountantCount: accountants,
    teacherCount: teachers,
    baseCurrency: sys?.baseCurrency ?? 'IQD',
    exchangeRate: sys?.exchangeRate ?? 150000,
    totalHours: kpis?.totalHours ?? 0,
    estimatedCostUSD: kpis?.estimatedCostUSD ?? 0,
    estimatedCostIQD: kpis?.estimatedCostIQD ?? 0,
  };
}

export async function getUniversityKpiMetrics(
  usersList?: UniversityUser[]
): Promise<UniversityKpiResult> {
  // 1. Try server API route first if in browser
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/admin/metrics', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          return json.data as UniversityKpiResult;
        }
        console.error('[userService] /api/admin/metrics returned non-success:', json);
      } else {
        console.error('[userService] /api/admin/metrics HTTP error:', res.status, res.statusText);
      }
    } catch (fetchErr) {
      console.error('[userService] Error fetching /api/admin/metrics:', fetchErr);
    }
  }

  // 2. Direct Supabase fallback calculation (e.g. server-side or if endpoint is unreachable)
  try {
    const supabase = createClient();
    const [timesheetsRes, rates, systemSettings, usersRes] = await Promise.all([
      supabase.from('timesheets').select('id, teacher_id, hours, status'),
      getAcademicRates(),
      getSystemSettings(),
      usersList && usersList.length > 0
        ? Promise.resolve(usersList)
        : supabase.from('users').select('id, academic_title, role, hourly_rate').then((r) => (r.data as any[]) || []),
    ]);

    if (timesheetsRes.error) {
      console.error('[userService] Error fetching timesheets in fallback:', timesheetsRes.error);
    }

    const timesheets = timesheetsRes.data || [];
    const approvedTimesheets = timesheets.filter((t) => {
      const s = String(t.status || '').toUpperCase();
      return s === 'APPROVED' || s === 'PAID' || s.includes('APPROVED');
    });

    const userMap = new Map<string, any>();
    (usersRes || []).forEach((u: any) => userMap.set(u.id, u));

    const rawExchangeRate = Number(systemSettings?.exchange_rate);
    const exchangeRatePerUSD =
      rawExchangeRate && rawExchangeRate >= 10000 ? rawExchangeRate / 100 : rawExchangeRate || 1500;
    const baseCurrency = (systemSettings?.base_currency || 'IQD') as 'USD' | 'IQD';

    let totalHours = 0;
    let totalCostUSD = 0;
    let totalCostIQD = 0;

    for (const ts of approvedTimesheets) {
      const hours = Number(ts.hours) || 0;
      totalHours += hours;

      const teacher = ts.teacher_id ? userMap.get(ts.teacher_id) : undefined;
      const title = teacher?.academic_title || teacher?.role || '';

      let rateUSD = 0;
      const matchedRate = rates.find(
        (r) => r.title && title && r.title.toLowerCase().trim() === title.toLowerCase().trim()
      );

      if (matchedRate && Number((matchedRate as any).hourly_rate_usd ?? matchedRate.hourly_rate) > 0) {
        rateUSD = Number((matchedRate as any).hourly_rate_usd ?? matchedRate.hourly_rate);
      } else if (title) {
        rateUSD = getRateForTitle(title, rates);
      }

      if (!rateUSD || isNaN(rateUSD) || rateUSD <= 0) {
        if (teacher?.hourly_rate && Number(teacher.hourly_rate) > 0) {
          rateUSD = Number(teacher.hourly_rate);
        } else {
          rateUSD = 45.0;
        }
      }

      const costUSD = hours * rateUSD;
      const costIQD = costUSD * exchangeRatePerUSD;

      totalCostUSD += costUSD;
      totalCostIQD += costIQD;
    }

    return {
      totalHours,
      estimatedCostUSD: totalCostUSD,
      estimatedCostIQD: totalCostIQD,
      exchangeRate: rawExchangeRate || 150000,
      baseCurrency,
      approvedCount: approvedTimesheets.length,
    };
  } catch (err) {
    console.error('[userService] Error calculating university KPI metrics:', err);
    return {
      totalHours: 0,
      estimatedCostUSD: 0,
      estimatedCostIQD: 0,
      exchangeRate: 150000,
      baseCurrency: 'IQD',
      approvedCount: 0,
    };
  }
}

function isTimesheetInActiveCycle(
  ts: Record<string, unknown>,
  payrollSettings: { id?: string; start_date?: string; end_date?: string } | null
): boolean {
  if (!payrollSettings) return true;

  // Match either active cycle_id
  if (payrollSettings.id && ts.cycle_id && String(ts.cycle_id) === String(payrollSettings.id)) {
    return true;
  }

  // Or filter where the log's date falls between active cycle's start_date and end_date
  if (ts.date) {
    const logDate = String(ts.date).split('T')[0];
    const startDate = payrollSettings.start_date ? String(payrollSettings.start_date).split('T')[0] : '';
    const endDate = payrollSettings.end_date ? String(payrollSettings.end_date).split('T')[0] : '';

    if (startDate && endDate) {
      return logDate >= startDate && logDate <= endDate;
    }
    if (startDate) {
      return logDate >= startDate;
    }
    if (endDate) {
      return logDate <= endDate;
    }
  }

  return false;
}

export async function getTeacherPortalData(teacherIdentifier?: string): Promise<TeacherPortalData> {
  const targetIdOrEmail = teacherIdentifier ? teacherIdentifier.trim() : '';

  try {
    const supabase = createClient();
    const payrollSettings = await getPayrollSettings();
    const activeCycleName = payrollSettings?.cycle_name || 'Active Cycle: Sep 25 - Oct 25';
    const systemSettings = await getSystemSettings();

    // 1. Fetch faculty member record (supports TEACHER, DEAN, VICE_DEAN, HOD, and COORDINATOR)
    let userQuery = supabase.from('users').select('*, department:departments(*)');
    if (targetIdOrEmail) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetIdOrEmail);
      if (isUuid) {
        userQuery = userQuery.eq('id', targetIdOrEmail);
      } else {
        userQuery = userQuery.ilike('email', targetIdOrEmail);
      }
    } else {
      userQuery = userQuery.in('role', ['TEACHER', 'DEAN', 'VICE_DEAN', 'HOD', 'COORDINATOR']).limit(1);
    }
    const { data: userRecList } = await userQuery;
    const userRec = Array.isArray(userRecList) ? userRecList[0] : userRecList;

    if (!userRec) {
      return EMPTY_TEACHER_PORTAL_DATA;
    }

    const currentTeacher: UniversityUser = {
      ...userRec,
      hourly_rate: Number(userRec.hourly_rate) || 40.0,
      academic_title: userRec.academic_title || 'Lecturer',
    } as UniversityUser;

    // 2. Fetch department HoD
    let departmentHod = EMPTY_TEACHER_PORTAL_DATA.departmentHod;
    if (userRec.department_id) {
      const { data: hodUser } = await supabase
        .from('users')
        .select('name, academic_title, email')
        .eq('department_id', userRec.department_id)
        .eq('role', 'HOD')
        .maybeSingle();

      if (hodUser) {
        departmentHod = {
          name: hodUser.name,
          title: hodUser.academic_title || 'Head of Department',
          avatarInitials: hodUser.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase(),
          email: hodUser.email,
        };
      }
    }

    // 3. Fetch personal timesheets for this faculty beneficiary strictly
    const { data: timesheets, error } = await supabase
      .from('timesheets')
      .select(`
        *,
        submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, academic_title),
        dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, academic_title),
        department_rel:departments(id, name, code)
      `)
      .eq('teacher_id', userRec.id)
      .order('created_at', { ascending: false })
      .order('date', { ascending: false });

    if (!error && timesheets && timesheets.length > 0) {
      const mappedLogs = timesheets.map((ts: Record<string, unknown>, idx: number) => {
        const rawStatus = String(ts.status || 'PENDING').toUpperCase();
        let status: 'APPROVED' | 'PENDING' | 'PENDING_HOD_APPROVAL' | 'REJECTED' = 'PENDING';
        if (rawStatus === 'APPROVED' || rawStatus === 'PAID') status = 'APPROVED';
        else if (rawStatus === 'REJECTED') status = 'REJECTED';
        else status = 'PENDING';

        const submitterObj = ts.submitted_by as { name?: string } | null;
        const deanApproverObj = ts.dean_approver as { name?: string } | null;
        const deptRelObj = ts.department_rel as { name?: string } | null;
        const submittedByName = submitterObj?.name || departmentHod.name || 'Head of Department';
        const endorsedByDeanName = deanApproverObj?.name || (ts.dean_approved_by ? 'Faculty Dean' : undefined);
        const approvedByName = 'Academic Coordinator';
        const departmentName = deptRelObj?.name || (ts.department as string) || userRec.department?.name || 'Department of Academic Studies';

        // Extract rejection note if present
        let rejectionReason: string | undefined = undefined;
        if (status === 'REJECTED' && ts.notes) {
          const notesStr = String(ts.notes);
          const match = notesStr.match(/\[Rejected by Coordinator:\s*([^\]]+)\]/i);
          if (match) {
            rejectionReason = match[1].trim();
          } else if (notesStr.toLowerCase().includes('reject')) {
            rejectionReason = notesStr.trim();
          }
        }

        const rawNotes = (ts.notes as string) || '';
        const cleanDeliverable = rawNotes.replace(/\[Rejected by Coordinator:[^\]]*\]/g, '').trim() ||
          (ts.session_type as string) ||
          'Instructional Extra Session';

        return {
          id: (ts.id as string) || `ts-${idx}`,
          date: new Date(ts.date as string).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }),
          dayAndTime: new Date(ts.date as string).toLocaleDateString('en-US', { weekday: 'long' }) + ', Session Completed',
          courseCode: (ts.course_code as string) || 'GEN',
          courseColor: (ts.course_code === 'IT204' ? 'amber' : ts.course_code === 'FYP-4' ? 'blue' : ts.course_code === 'EVAL' ? 'purple' : 'red') as 'red' | 'blue' | 'amber' | 'purple',
          deliverable: cleanDeliverable,
          duration: Number(ts.hours) || 0,
          durationFormatted: `${Number(ts.hours).toFixed(1)} hrs`,
          loggedByName: submittedByName,
          submissionRef: `#LOG-${9900 - idx * 15}`,
          status,
          departmentName,
          submittedByName,
          sessionType: (ts.session_type as string) || 'Instructional Extra Session',
          rejectionReason,
          isSpecialCondition: Boolean(ts.is_special_condition),
          specialConditionReason: (ts.special_condition_reason as string) || undefined,
          created_at: (ts.created_at as string) || undefined,
          rawDate: (ts.date as string) || undefined,
        };
      });

      // 1. Strict Active Cycle Filtering (matches active cycle_id OR falls between active cycle's start_date and end_date)
      const activeCycleTimesheets = timesheets.filter((ts: Record<string, unknown>) =>
        isTimesheetInActiveCycle(ts, payrollSettings)
      );

      // 2. Completely exclude any log where status === 'REJECTED'
      const validActiveCycleTimesheets = activeCycleTimesheets.filter((ts: Record<string, unknown>) => {
        const rawStatus = String(ts.status || '').toUpperCase();
        return rawStatus !== 'REJECTED';
      });

      // 3. Total Extra Hours: Sum of active cycle non-rejected logs
      const totalHours = validActiveCycleTimesheets.reduce(
        (acc: number, ts: Record<string, unknown>) => acc + (Number(ts.hours) || 0),
        0
      );
      // Resolve canonical IQD hourly rate: prefer timesheet's locked_rate_iqd, or title rate
      const tsWithRate = timesheets.find((ts: Record<string, unknown>) => ts.locked_rate_iqd != null && Number(ts.locked_rate_iqd) > 0);
      let hourlyRate = tsWithRate ? Number(tsWithRate.locked_rate_iqd) : 0;
      if (!hourlyRate || hourlyRate <= 0) {
        if (currentTeacher.hourly_rate && Number(currentTeacher.hourly_rate) > 1000) {
          hourlyRate = Number(currentTeacher.hourly_rate);
        } else {
          hourlyRate = getRateIqdForTitle(currentTeacher.academic_title || currentTeacher.role);
        }
      }

      // 4. Approved Payout: Only calculate Total Payout using logs that are APPROVED or PAID in the active cycle
      const approvedCycleTimesheets = validActiveCycleTimesheets.filter((ts: Record<string, unknown>) => {
        const rawStatus = String(ts.status || '').toUpperCase();
        return rawStatus === 'APPROVED' || rawStatus === 'PAID';
      });

      const approvedHours = approvedCycleTimesheets.reduce(
        (acc: number, ts: Record<string, unknown>) => acc + (Number(ts.hours) || 0),
        0
      );
      const totalPayout = approvedHours * hourlyRate;

      // 5. Group courses for Hours by Course & Activity breakdown (strictly non-rejected active cycle logs)
      const courseMap = new Map<string, number>();
      validActiveCycleTimesheets.forEach((ts: Record<string, unknown>) => {
        const code = (ts.course_code as string) || 'GEN';
        const hrs = Number(ts.hours) || 0;
        courseMap.set(code, (courseMap.get(code) || 0) + hrs);
      });

      const colors = ['#721c3b', '#ffbe3b', '#0b1c30', '#4a6b82', '#6b7280'];
      const courseBreakdown = Array.from(courseMap.entries()).map(([code, hrs], idx) => ({
        code,
        name: code,
        hours: hrs,
        percentage: totalHours > 0 ? Math.round((hrs / totalHours) * 100) : 0,
        color: colors[idx % colors.length],
        dotColor: colors[idx % colors.length],
      }));

      const monthlyCap = 40;
      const capacityFulfilled = Math.min(Math.round((totalHours / monthlyCap) * 100), 100);
      const weeklyCap = currentTeacher.max_weekly_hours != null ? Number(currentTeacher.max_weekly_hours) : 8.0;

      return {
        ...EMPTY_TEACHER_PORTAL_DATA,
        teacher: currentTeacher,
        hourlyRate,
        totalExtraHours: totalHours,
        monthlyCapHours: monthlyCap,
        weeklyCapHours: weeklyCap,
        capacityFulfilledPercentage: capacityFulfilled,
        estimatedPayout: totalPayout,
        grossAmount: totalPayout,
        departmentHod,
        courseBreakdown,
        logs: mappedLogs,
        activeCycleName,
        systemSettings,
      };
    }

    // Teacher exists but has 0 timesheets logged yet
    let fallbackHourlyRate = 0;
    if (currentTeacher.hourly_rate && Number(currentTeacher.hourly_rate) > 1000) {
      fallbackHourlyRate = Number(currentTeacher.hourly_rate);
    } else {
      fallbackHourlyRate = getRateIqdForTitle(currentTeacher.academic_title || currentTeacher.role);
    }

    return {
      ...EMPTY_TEACHER_PORTAL_DATA,
      teacher: currentTeacher,
      hourlyRate: fallbackHourlyRate,
      weeklyCapHours: currentTeacher.max_weekly_hours != null ? Number(currentTeacher.max_weekly_hours) : 8.0,
      departmentHod,
      activeCycleName,
      systemSettings,
    };
  } catch (err) {
    console.error('Error fetching teacher portal data from Supabase:', err);
  }

  return EMPTY_TEACHER_PORTAL_DATA;
}


