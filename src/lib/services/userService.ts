import { createClient } from '@/lib/supabase/client';
import { Department, UniversityUser, UserRole, EmploymentType, DashboardMetrics, TeacherPortalData, EMPTY_TEACHER_PORTAL_DATA } from '@/types/database';
import { getPayrollSettings } from './payrollSettingsService';
import { getSystemSettings } from './systemSettingsService';
import { getAcademicRates, getRateForTitle, getRateIqdForTitle } from './rateService';
import { recordAuditLog, resolveClientActor } from './auditService';
import { getEffectiveRoles, hasRole, normalizeRolesArray, resolveCanonicalPrimaryRole } from '@/lib/utils/roles';
import {
  formatPayrollCycleKey,
  getPriorCycleClassInfo,
  resolveEffectivePayrollCycleKey,
} from '@/lib/utils';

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
    const [{ data, error }, { data: faculties }, { data: deptHeads }] = await Promise.all([
      supabase
        .from('users')
        .select('*, department:departments(*)')
        .order('created_at', { ascending: false }),
      supabase.from('faculties').select('id, dean_user_id').not('dean_user_id', 'is', null),
      supabase.from('department_heads').select('user_id, department_id'),
    ]);

    if (!error && data) {
      const facByDean = new Map<string, string>();
      (faculties || []).forEach((f: { id: string; dean_user_id: string | null }) => {
        if (f.dean_user_id) facByDean.set(f.dean_user_id, f.id);
      });

      const dhByUser = new Map<string, string[]>();
      (deptHeads || []).forEach((dh: { user_id: string; department_id: string }) => {
        const list = dhByUser.get(dh.user_id) || [];
        if (dh.department_id && !list.includes(dh.department_id)) list.push(dh.department_id);
        dhByUser.set(dh.user_id, list);
      });

      const mapped = data.map((u: Record<string, unknown>) => {
        const uid = String(u.id || '');
        const managedFacultyId = (u.managed_faculty_id as string | null) || facByDean.get(uid) || null;
        const dhIds = dhByUser.get(uid) || [];
        const existingManaged = Array.isArray(u.managed_department_ids) ? (u.managed_department_ids as string[]) : [];
        const managedDeptIds = Array.from(new Set([...existingManaged, ...dhIds].filter(Boolean)));

        const effectiveRoles = getEffectiveRoles({
          role: u.role as UserRole,
          roles: u.roles as UserRole[] | undefined,
          managed_faculty_id: managedFacultyId,
          managed_department_ids: managedDeptIds,
        });

        return {
          ...u,
          managed_faculty_id: managedFacultyId,
          managed_department_ids: managedDeptIds,
          roles: effectiveRoles,
          department: u.department || (u.department_id ? deptMap.get(u.department_id as string) : null),
        };
      }) as UniversityUser[];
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
  managedFacultyId?: string | null,
  roles?: UserRole[] | null
): Promise<{ success: boolean; error?: string; user?: UniversityUser }> {
  const normalizedRoles = normalizeRolesArray(role, roles);
  const canonicalRole = resolveCanonicalPrimaryRole(normalizedRoles);
  const hasHod = normalizedRoles.includes('HOD');
  const hasDean = normalizedRoles.includes('DEAN');

  // Resolve primary department_id: if departmentIds is provided, default to first department
  let resolvedDeptId =
    departmentId !== undefined
      ? departmentId
      : departmentIds && departmentIds.length > 0
        ? departmentIds[0]
        : null;

  // Enforce 2-department limit for HoD and clear managed_department_ids for non-HoD
  let resolvedManagedIds: string[] = [];
  if (hasHod) {
    const rawManaged =
      managedDepartmentIds !== undefined && managedDepartmentIds !== null
        ? managedDepartmentIds
        : departmentIds && departmentIds.length > 0
          ? departmentIds
          : resolvedDeptId
            ? [resolvedDeptId]
            : [];
    resolvedManagedIds = Array.from(new Set(rawManaged.filter(Boolean))).slice(0, 2);
    if (!resolvedDeptId && resolvedManagedIds.length > 0) {
      resolvedDeptId = resolvedManagedIds[0];
    }
  }

  const resolvedFacultyId = hasDean ? (managedFacultyId || null) : null;
  const resolvedDeptIds = hasHod ? resolvedManagedIds : (resolvedDeptId ? [resolvedDeptId] : []);

  // 1. Try server admin API first for atomic multi-table sync & server audit logging
  if (typeof window !== 'undefined') {
    try {
      const apiRes = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          role: canonicalRole,
          roles: normalizedRoles,
          department_id: resolvedDeptId,
          department_ids: resolvedDeptIds,
          departments: departmentNames,
          managed_department_ids: resolvedManagedIds,
          managed_faculty_id: hasDean ? managedFacultyId : null,
          academic_title: academicTitle,
          hourly_rate: hourlyRate,
          max_weekly_hours: maxWeeklyHours,
        }),
      });
      if (apiRes.ok) {
        const json = await apiRes.json();
        if (json.success && json.data) {
          const updatedUser: UniversityUser = {
            ...json.data,
            roles: normalizedRoles,
            managed_department_ids: resolvedManagedIds,
            managed_faculty_id: json.data.managed_faculty_id ?? resolvedFacultyId,
          };
          updateLocalUser(updatedUser);
          return { success: true, user: updatedUser };
        }
      }
    } catch (apiErr) {
      console.warn('[userService] /api/admin/users PATCH fallback to direct Supabase:', apiErr);
    }
  }

  try {
    const supabase = createClient();

    // 1. Fetch current row (old_values) before updating
    const { data: oldUser } = await supabase
      .from('users')
      .select('*, department:departments(*)')
      .eq('id', userId)
      .maybeSingle();

    const updatePayload: Record<string, unknown> = {
      role: canonicalRole,
      roles: normalizedRoles,
      department_id: resolvedDeptId,
      managed_department_ids: resolvedManagedIds,
      updated_at: new Date().toISOString(),
    };

    if (hasDean) {
      if (managedFacultyId !== undefined) {
        updatePayload.managed_faculty_id = managedFacultyId;
      }
    } else {
      updatePayload.managed_faculty_id = null;
    }

    if (hasHod) {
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
      // Sync department_heads
      if (!hasHod || resolvedManagedIds.length === 0) {
        await supabase.from('department_heads').delete().eq('user_id', userId);
      } else {
        await supabase
          .from('department_heads')
          .delete()
          .eq('user_id', userId)
          .not('department_id', 'in', `(${resolvedManagedIds.join(',')})`);
        for (const deptId of resolvedManagedIds) {
          await supabase
            .from('department_heads')
            .upsert({ department_id: deptId, user_id: userId }, { onConflict: 'department_id,user_id' });
        }
      }

      // Sync faculties.dean_user_id
      if (!hasDean) {
        await supabase.from('faculties').update({ dean_user_id: null }).eq('dean_user_id', userId);
      } else if (managedFacultyId) {
        await supabase
          .from('faculties')
          .update({ dean_user_id: null })
          .eq('dean_user_id', userId)
          .neq('id', managedFacultyId);
        await supabase.from('faculties').update({ dean_user_id: userId }).eq('id', managedFacultyId);
      }
      // update local mirror
      updateLocalUser(data as UniversityUser);

      // Compute exact diff summary
      const diffParts: string[] = [];
      const oldRolesStr = oldUser ? getEffectiveRoles(oldUser).join(' + ') : '';
      const newRolesStr = normalizedRoles.join(' + ');
      if (oldUser && oldRolesStr !== newRolesStr) {
        diffParts.push(`Role: ${oldRolesStr} → ${newRolesStr}`);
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
          : `Role: ${newRolesStr} | Cap: ${maxWeeklyHours ?? data.max_weekly_hours ?? 8}h/wk`;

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
          roles: oldUser?.roles,
          max_weekly_hours: oldUser?.max_weekly_hours,
          academic_title: oldUser?.academic_title,
          department_id: oldUser?.department_id,
          hourly_rate: oldUser?.hourly_rate,
        },
        new_values: {
          role: data.role,
          roles: data.roles || normalizedRoles,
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

    const targetDept = resolvedDeptId ? depts.find((d) => d.id === resolvedDeptId) : null;

    const updated: UniversityUser[] = currentUsers.map((u) => {
      if (u.id === userId) {
        return {
          ...u,
          role: canonicalRole,
          roles: normalizedRoles,
          department_id: resolvedDeptId,
          managed_department_ids: resolvedManagedIds,
          managed_faculty_id: hasDean ? (managedFacultyId ?? u.managed_faculty_id ?? null) : null,
          department_ids: hasHod ? resolvedManagedIds : (resolvedDeptId ? [resolvedDeptId] : []),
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
    roles: userData.roles && userData.roles.length > 0 ? userData.roles : [userData.role],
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
  const staff = users.filter((u) => !hasRole(u, 'SUPER_ADMIN'));
  const coordinators = staff.filter((u) => hasRole(u, 'COORDINATOR')).length;
  const hods = staff.filter((u) => hasRole(u, 'HOD')).length;
  const accountants = staff.filter((u) => hasRole(u, 'ACCOUNTANT')).length;
  const teachers = staff.filter((u) => hasRole(u, 'TEACHER')).length;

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
  payrollSettings: { id?: string; active_cycle_id?: string | null; start_date?: string; end_date?: string } | null
): boolean {
  if (!payrollSettings) return true;
  const activeCycleKey = formatPayrollCycleKey(payrollSettings.start_date, payrollSettings.end_date);
  const rawStatus = String(ts.status || '').toUpperCase();

  // Settled / Approved payouts are governed strictly by their stamped `payroll_cycle`
  if (rawStatus === 'APPROVED' || rawStatus === 'PAID') {
    const tsCycleKey = resolveEffectivePayrollCycleKey(ts as any);
    if (activeCycleKey && tsCycleKey) {
      return tsCycleKey === activeCycleKey;
    }
  }

  // Pending claims belong to the active review pipeline (including prior-cycle classes awaiting approval)
  if (
    rawStatus === 'PENDING' ||
    rawStatus === 'PENDING_DEAN' ||
    rawStatus === 'PENDING_COORDINATOR' ||
    rawStatus === 'PENDING_HOD_APPROVAL'
  ) {
    return true;
  }

  // Fallback date filter for non-settled rows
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

    // 2. Fetch department HoD (supports dual Dean+HoD and department_heads links)
    let departmentHod = EMPTY_TEACHER_PORTAL_DATA.departmentHod;
    if (userRec.department_id) {
      let hodUser: { name: string; academic_title?: string | null; email: string } | null = null;
      const { data: dhRow } = await supabase
        .from('department_heads')
        .select('user:users!department_heads_user_id_fkey(name, academic_title, email)')
        .eq('department_id', userRec.department_id)
        .limit(1)
        .maybeSingle();

      if (dhRow && (dhRow as any).user) {
        hodUser = (dhRow as any).user;
      } else {
        const { data: legacyHod } = await supabase
          .from('users')
          .select('name, academic_title, email')
          .eq('department_id', userRec.department_id)
          .or('role.eq.HOD,roles.cs.{HOD}')
          .limit(1)
          .maybeSingle();
        hodUser = legacyHod;
      }

      if (hodUser) {
        departmentHod = {
          name: hodUser.name,
          title: hodUser.academic_title || 'Head of Department',
          avatarInitials: hodUser.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase(),
          email: hodUser.email,
        };
      }
    }

    // 3. Fetch personal timesheets for this faculty beneficiary strictly + course catalog for clean titles/stages
    const [{ data: timesheets, error }, { data: coursesCatalog }] = await Promise.all([
      supabase
        .from('timesheets')
        .select(`
          *,
          submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id, academic_title),
          dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles, academic_title),
          department_rel:departments(id, name, code)
        `)
        .eq('teacher_id', userRec.id)
        .order('created_at', { ascending: false })
        .order('date', { ascending: false }),
      supabase
        .from('courses')
        .select('code, course_code, name, course_name, stage:stages(name, level)'),
    ]);

    const courseCatalogMap = new Map<string, { title: string; stage?: string }>();
    (coursesCatalog || []).forEach((c: Record<string, unknown>) => {
      const codeKey = String(c.code || c.course_code || '').trim().toUpperCase();
      const titleVal = String(c.course_name || c.name || '').trim();
      const stageRel = c.stage as { name?: string; level?: number } | null;
      const stageLabel = stageRel?.name || (stageRel?.level ? `Stage ${stageRel.level}` : '');
      if (codeKey && titleVal) {
        courseCatalogMap.set(codeKey, { title: titleVal, stage: stageLabel || undefined });
      }
    });

    if (!error && timesheets && timesheets.length > 0) {
      const mappedLogs = timesheets.map((ts: Record<string, unknown>, idx: number) => {
        const rawStatus = String(ts.status || 'PENDING').toUpperCase();
        let status: 'APPROVED' | 'PENDING' | 'PENDING_HOD_APPROVAL' | 'REJECTED' | 'EXPIRED' = 'PENDING';
        if (rawStatus === 'APPROVED' || rawStatus === 'PAID') status = 'APPROVED';
        else if (rawStatus === 'REJECTED') status = 'REJECTED';
        else if (rawStatus === 'EXPIRED') status = 'EXPIRED';
        else status = 'PENDING';

        const submitterObj = ts.submitted_by as {
          id?: string;
          name?: string;
          email?: string;
          role?: string;
          roles?: string[];
          managed_faculty_id?: string | null;
          academic_title?: string | null;
        } | null;
        const deanApproverObj = ts.dean_approver as {
          id?: string;
          name?: string;
          email?: string;
          role?: string;
          roles?: string[];
          academic_title?: string | null;
        } | null;
        const deptRelObj = ts.department_rel as { id?: string; name?: string } | null;
        const submittedByName = submitterObj?.name || departmentHod.name || 'Head of Department';
        const endorsedByDeanName = deanApproverObj?.name || (ts.dean_approved_by ? 'Faculty Dean' : undefined);
        const approvedByName = 'Academic Coordinator';
        const departmentName = deptRelObj?.name || (ts.department as string) || userRec.department?.name || 'Department of Academic Studies';

        // Resolve rejection feedback (prefer explicit rejection_reason column, fallback to legacy bracket notes)
        let rejectionReason: string | undefined = ts.rejection_reason
          ? String(ts.rejection_reason).trim() || undefined
          : undefined;
        if (!rejectionReason && status === 'REJECTED' && ts.notes) {
          const notesStr = String(ts.notes);
          const match = notesStr.match(/\[Rejected by (?:Coordinator|Dean|HoD):\s*([^\]]+)\]/i);
          if (match) {
            rejectionReason = match[1].trim();
          } else if (notesStr.toLowerCase().includes('reject')) {
            rejectionReason = notesStr.trim();
          }
        }

        const codeKey = String(ts.course_code || 'GEN').trim().toUpperCase();
        const rawActivity = String(ts.course_activity || '').trim();
        const matchedCourse = courseCatalogMap.get(codeKey);
        const stageMatch = rawActivity.match(/\((Stage\s*\d+|Postgraduate[^)]*)\)/i);
        const resolvedStage = stageMatch?.[1] || matchedCourse?.stage || undefined;

        const cleanTitleFromActivity = rawActivity
          ? rawActivity
              .replace(new RegExp(`^${codeKey}:?\\s*`, 'i'), '')
              .replace(/\s*\((?:Stage\s*\d+|Postgraduate[^)]*)\)\s*/gi, '')
              .replace(/\s*[•\-]\s*(?:Cycle|Active\s+Cycle|(?:Fall|Spring|Summer)\s+Semester)[^\n]*/gi, '')
              .trim()
          : '';
        const cleanCourseTitle = matchedCourse?.title || cleanTitleFromActivity || (ts.session_type as string) || 'Instructional Extra Session';
        const resolvedCourseActivity =
          rawActivity ||
          `${codeKey}: ${cleanCourseTitle}${resolvedStage ? ` (${resolvedStage})` : ''}`;

        const rawNotes = (ts.notes as string) || '';
        const cleanedNotes = rawNotes.replace(/\[Rejected by (?:Coordinator|Dean|HoD):[^\]]*\]/gi, '').trim();
        const cleanDeliverable =
          cleanCourseTitle ||
          cleanedNotes ||
          (ts.session_type as string) ||
          'Instructional Extra Session';

        return {
          id: (ts.id as string) || `ts-${idx}`,
          date: new Date(ts.date as string).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }),
          dayAndTime: new Date(ts.date as string).toLocaleDateString('en-US', { weekday: 'long' }) + ', Session Completed',
          courseCode: codeKey || 'GEN',
          courseColor: (ts.course_code === 'IT204' ? 'amber' : ts.course_code === 'FYP-4' ? 'blue' : ts.course_code === 'EVAL' ? 'purple' : 'red') as 'red' | 'blue' | 'amber' | 'purple',
          deliverable: cleanDeliverable,
          courseTitle: cleanCourseTitle,
          courseStage: resolvedStage,
          courseActivity: resolvedCourseActivity,
          notes: cleanedNotes || null,
          duration: Number(ts.hours) || 0,
          durationFormatted: `${Number(ts.hours).toFixed(1)} hrs`,
          loggedByName: submittedByName,
          submissionRef: `#LOG-${9900 - idx * 15}`,
          status,
          rawStatus,
          teacherId: (ts.teacher_id as string) || userRec.id,
          departmentName,
          departmentId: (ts.department_id as string) || deptRelObj?.id || userRec.department_id || null,
          submittedById: (ts.submitted_by_id as string) || undefined,
          submittedByName,
          submittedBy: submitterObj?.id
            ? {
                id: submitterObj.id,
                name: submitterObj.name || submittedByName,
                email: submitterObj.email || '',
                role: submitterObj.role as any,
                roles: submitterObj.roles as any,
                managed_faculty_id: submitterObj.managed_faculty_id ?? null,
                academic_title: submitterObj.academic_title ?? null,
              }
            : null,
          endorsedByDeanName,
          deanApprovedBy: (ts.dean_approved_by as string) || null,
          deanApprovedAt: (ts.dean_approved_at as string) || null,
          deanEndorsementNote: (ts.dean_endorsement_note as string) || null,
          deanApprover: deanApproverObj?.id
            ? {
                id: deanApproverObj.id,
                name: deanApproverObj.name || 'Faculty Dean',
                email: deanApproverObj.email || '',
                role: deanApproverObj.role as any,
                roles: deanApproverObj.roles as any,
                academic_title: deanApproverObj.academic_title ?? null,
              }
            : null,
          approvedByName,
          approvedAt: (ts.approved_at as string) || null,
          sessionType: (ts.session_type as string) || 'Instructional Extra Session',
          rejectionReason,
          rejectedByRole: (ts.rejected_by_role as 'DEAN' | 'COORDINATOR' | null) || null,
          expirationReason: (ts.expiration_reason as string) || null,
          expiredAt: (ts.expired_at as string) || null,
          billingCycleId: (ts.billing_cycle_id as string) || null,
          payrollCycle: resolveEffectivePayrollCycleKey(ts as any) || null,
          ...(() => {
            const activeKey = formatPayrollCycleKey(payrollSettings?.start_date, payrollSettings?.end_date);
            const settlementKey =
              (ts.payroll_cycle as string | null) ||
              (rawStatus === 'APPROVED' || rawStatus === 'PAID'
                ? resolveEffectivePayrollCycleKey(ts as any)
                : activeKey);
            const priorInfo = getPriorCycleClassInfo(ts.date as string, settlementKey);
            return {
              isPriorCycleClass: priorInfo.isPriorCycle,
              priorCycleLabel: priorInfo.auditLabel || undefined,
            };
          })(),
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

      // 2. Completely exclude any log where status === 'REJECTED' or 'EXPIRED'
      const validActiveCycleTimesheets = activeCycleTimesheets.filter((ts: Record<string, unknown>) => {
        const rawStatus = String(ts.status || '').toUpperCase();
        return rawStatus !== 'REJECTED' && rawStatus !== 'EXPIRED';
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
        activeCycleKey: formatPayrollCycleKey(payrollSettings?.start_date, payrollSettings?.end_date) || undefined,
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
      activeCycleKey: formatPayrollCycleKey(payrollSettings?.start_date, payrollSettings?.end_date) || undefined,
      systemSettings,
    };
  } catch (err) {
    console.error('Error fetching teacher portal data from Supabase:', err);
  }

  return EMPTY_TEACHER_PORTAL_DATA;
}


