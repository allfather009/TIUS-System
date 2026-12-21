import { createClient } from '@/lib/supabase/client';
import { Timesheet, UniversityUser } from '@/types/database';

/**
 * Fetch all active faculty members (teachers) in one or more departments from Supabase.
 */
export async function getDepartmentTeachers(
  departmentId: string | string[]
): Promise<UniversityUser[]> {
  const ids = Array.isArray(departmentId) ? departmentId.filter(Boolean) : [departmentId].filter(Boolean);
  if (ids.length === 0) return [];

  try {
    const supabase = createClient();

    let query = supabase
      .from('users')
      .select('*, department:departments(*)')
      .eq('is_active', true)
      .order('name');

    if (ids.length === 1) {
      query = query.eq('department_id', ids[0]);
    } else {
      query = query.in('department_id', ids);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[HOD Service] Error fetching department teachers:', error);
      return [];
    }

    return (data || []) as UniversityUser[];
  } catch (err) {
    console.error('[HOD Service] Exception fetching department teachers:', err);
    return [];
  }
}

/**
 * Helper function to fetch all teachers affiliated with an HoD's assigned department(s).
 * Supports HoDs assigned to 1 or 2 departments (via managed_department_ids, department_heads, or primary department_id).
 */
export async function getTeachersForHodDepartments(
  hodOrDepartments: UniversityUser | string | string[]
): Promise<UniversityUser[]> {
  try {
    const supabase = createClient();
    let departmentIds: string[] = [];

    if (Array.isArray(hodOrDepartments)) {
      departmentIds = hodOrDepartments.filter(Boolean);
    } else if (typeof hodOrDepartments === 'object' && hodOrDepartments !== null) {
      if (
        hodOrDepartments.managed_department_ids &&
        Array.isArray(hodOrDepartments.managed_department_ids) &&
        hodOrDepartments.managed_department_ids.length > 0
      ) {
        departmentIds.push(...hodOrDepartments.managed_department_ids.filter(Boolean));
      }
      if (
        departmentIds.length === 0 &&
        hodOrDepartments.department_ids &&
        Array.isArray(hodOrDepartments.department_ids)
      ) {
        departmentIds.push(...hodOrDepartments.department_ids.filter(Boolean));
      }
      if (departmentIds.length === 0 && hodOrDepartments.department_id) {
        departmentIds.push(hodOrDepartments.department_id);
      }
      if (departmentIds.length === 0 && hodOrDepartments.id) {
        const { data: deptHeads } = await supabase
          .from('department_heads')
          .select('department_id')
          .eq('user_id', hodOrDepartments.id);
        if (deptHeads && deptHeads.length > 0) {
          departmentIds.push(
            ...deptHeads.map((dh: { department_id: string }) => dh.department_id).filter(Boolean)
          );
        }
      }
    } else if (typeof hodOrDepartments === 'string') {
      const val = hodOrDepartments.trim();
      if (val) {
        const { data: deptHeads } = await supabase
          .from('department_heads')
          .select('department_id')
          .eq('user_id', val);
        if (deptHeads && deptHeads.length > 0) {
          departmentIds.push(
            ...deptHeads.map((dh: { department_id: string }) => dh.department_id).filter(Boolean)
          );
        } else {
          const { data: userRow } = await supabase
            .from('users')
            .select('department_id, managed_department_ids, department_ids')
            .eq('id', val)
            .maybeSingle();

          if (
            userRow?.managed_department_ids &&
            Array.isArray(userRow.managed_department_ids) &&
            userRow.managed_department_ids.length > 0
          ) {
            departmentIds.push(...userRow.managed_department_ids.filter(Boolean));
          } else if (userRow?.department_id) {
            departmentIds.push(userRow.department_id);
          } else {
            departmentIds.push(val);
          }
        }
      }
    }

    const uniqueDeptIds = Array.from(new Set(departmentIds.filter(Boolean)));
    if (uniqueDeptIds.length === 0) return [];

    return await getDepartmentTeachers(uniqueDeptIds);
  } catch (err) {
    console.error('[HOD Service] Exception in getTeachersForHodDepartments:', err);
    return [];
  }
}

/**
 * Fetch timesheets strictly for teachers in the given department(s).
 */
export async function getDepartmentTimesheets(
  departmentId: string | string[],
  _teachersList?: UniversityUser[],
  departmentNames?: string | string[]
): Promise<Timesheet[]> {
  const ids = Array.isArray(departmentId) ? departmentId.filter(Boolean) : [departmentId].filter(Boolean);
  if (ids.length === 0) return [];

  try {
    const supabase = createClient();

    let query = supabase
      .from('timesheets')
      .select(
        '*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status, closed_at), teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles)'
      )
      .order('created_at', { ascending: false })
      .order('date', { ascending: false });

    let teacherIds: string[] = (_teachersList || []).map((t) => t.id).filter(Boolean);
    if (teacherIds.length === 0) {
      const fetchedTeachers = await getDepartmentTeachers(ids);
      teacherIds = fetchedTeachers.map((t) => t.id).filter(Boolean);
    }

    const isUuid = (val: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    const names = [
      ...(Array.isArray(departmentNames) ? departmentNames : departmentNames ? [departmentNames] : []),
      ...ids.filter((id) => !isUuid(id)),
    ].filter(Boolean);
    const uuidIds = ids.filter(isUuid);

    const orClauses: string[] = [];
    if (names.length > 0) {
      orClauses.push(`department.in.(${names.map((n) => `"${n}"`).join(',')})`);
    }
    if (uuidIds.length > 0) {
      orClauses.push(`department_id.in.(${uuidIds.join(',')})`);
    }
    if (teacherIds.length > 0) {
      orClauses.push(`teacher_id.in.(${teacherIds.join(',')})`);
    }

    if (orClauses.length > 0) {
      query = query.or(orClauses.join(','));
    }

    const { data, error } = await query;

    if (error) {
      console.error('[HOD Service] Error fetching department timesheets:', error.message || error);
      return [];
    }

    return (data || []) as Timesheet[];
  } catch (err) {
    console.error('[HOD Service] Exception fetching department timesheets:', err);
    return [];
  }
}

/**
 * Fetch pending teacher requests specifically matching status = 'PENDING_HOD_APPROVAL' or 'PENDING'.
 */
export async function getPendingTeacherRequests(
  departmentId: string | string[],
  departmentNames?: string | string[]
): Promise<Timesheet[]> {
  const ids = Array.isArray(departmentId) ? departmentId.filter(Boolean) : [departmentId].filter(Boolean);
  if (ids.length === 0) return [];

  try {
    const supabase = createClient();

    let query = supabase
      .from('timesheets')
      .select(
        '*, teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id)'
      )
      .in('status', ['PENDING', 'PENDING_HOD_APPROVAL'])
      .order('created_at', { ascending: false })
      .order('date', { ascending: false });

    const fetchedTeachers = await getDepartmentTeachers(ids);
    const teacherIds = fetchedTeachers.map((t) => t.id).filter(Boolean);

    const isUuid = (val: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    const names = [
      ...(Array.isArray(departmentNames) ? departmentNames : departmentNames ? [departmentNames] : []),
      ...ids.filter((id) => !isUuid(id)),
    ].filter(Boolean);
    const uuidIds = ids.filter(isUuid);

    const orClauses: string[] = [];
    if (names.length > 0) {
      orClauses.push(`department.in.(${names.map((n) => `"${n}"`).join(',')})`);
    }
    if (uuidIds.length > 0) {
      orClauses.push(`department_id.in.(${uuidIds.join(',')})`);
    }
    if (teacherIds.length > 0) {
      orClauses.push(`teacher_id.in.(${teacherIds.join(',')})`);
    }

    if (orClauses.length > 0) {
      query = query.or(orClauses.join(','));
    }

    const { data, error } = await query;

    if (error) {
      console.error('[HOD Service] Error fetching pending requests:', error.message || error);
      return [];
    }

    return (data || []) as Timesheet[];
  } catch (err) {
    console.error('[HOD Service] Exception fetching pending requests:', err);
    return [];
  }
}

/**
 * Create a new Extra Hours request strictly via POST /api/requests.
 * Zero direct client-Supabase fallback.
 */
export async function createTimesheet(data: {
  teacher_id: string;
  date: string;
  hours: number;
  course_code?: string;
  course_activity?: string;
  session_type?: string;
  notes?: string;
  hod_id?: string;
  submitted_by_id?: string;
  department?: string;
  department_id?: string;
  is_special_condition?: boolean;
  special_condition_reason?: string;
}): Promise<{ success: boolean; timesheet?: Timesheet; request?: Timesheet; error?: string }> {
  try {
    const apiRes = await fetch('/api/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success && apiJson?.data) {
      return {
        success: true,
        timesheet: apiJson.data as Timesheet,
        request: apiJson.data as Timesheet,
      };
    }
    return {
      success: false,
      error: apiJson?.error || `Failed to create request/timesheet (HTTP ${apiRes.status})`,
    };
  } catch (err) {
    console.error('[HOD Service] Exception during createTimesheet:', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to create request/timesheet',
    };
  }
}

export const createRequest = createTimesheet;

/**
 * Update an existing timesheet record strictly via PUT /api/requests.
 * Zero direct client-Supabase fallback.
 */
export async function updateTimesheet(
  id: string,
  updates: Partial<Timesheet>
): Promise<{ success: boolean; error?: string }> {
  try {
    const safeUpdates = { ...updates };
    delete (safeUpdates as Partial<Timesheet>).payroll_cycle;

    const apiRes = await fetch('/api/requests', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        ...safeUpdates,
      }),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      return { success: true };
    }
    return {
      success: false,
      error: apiJson?.error || `Update failed (HTTP ${apiRes.status})`,
    };
  } catch (err) {
    console.error('[HOD Service] Exception during updateTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Update failed' };
  }
}

/**
 * Delete a timesheet record strictly via DELETE /api/requests.
 * Zero direct client-Supabase fallback.
 */
export async function deleteTimesheet(
  id: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const apiRes = await fetch(`/api/requests?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      return { success: true };
    }
    return {
      success: false,
      error: apiJson?.error || `Delete failed (HTTP ${apiRes.status})`,
    };
  } catch (err) {
    console.error('[HOD Service] Exception during deleteTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Delete failed' };
  }
}

/**
 * Approve an individual timesheet request strictly via PATCH /api/requests.
 * Zero direct client-Supabase fallback.
 */
export async function approveTimesheet(
  id: string,
  _hodId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const apiRes = await fetch('/api/requests', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: [id],
        status: 'APPROVED',
      }),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      return { success: true };
    }
    return {
      success: false,
      error: apiJson?.error || `Approve failed (HTTP ${apiRes.status})`,
    };
  } catch (err) {
    console.error('[HOD Service] Exception during approveTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Approve failed' };
  }
}

/**
 * Reject an individual timesheet request strictly via PATCH /api/requests.
 * Zero direct client-Supabase fallback.
 */
export async function rejectTimesheet(
  id: string,
  _hodId: string,
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const apiRes = await fetch('/api/requests', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: [id],
        status: 'REJECTED',
        reason,
      }),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      return { success: true };
    }
    return {
      success: false,
      error: apiJson?.error || `Reject failed (HTTP ${apiRes.status})`,
    };
  } catch (err) {
    console.error('[HOD Service] Exception during rejectTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Reject failed' };
  }
}

/**
 * Batch approve pending timesheets for department(s) strictly via PATCH /api/requests.
 * Zero direct client-Supabase fallback.
 */
export async function batchApproveDepartmentTimesheets(
  departmentId: string | string[],
  _hodId: string
): Promise<{ success: boolean; approvedCount: number }> {
  try {
    const pending = await getPendingTeacherRequests(departmentId);
    const ids = pending.map((r) => r.id).filter(Boolean);
    if (ids.length === 0) {
      return { success: true, approvedCount: 0 };
    }

    const apiRes = await fetch('/api/requests', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids,
        status: 'APPROVED',
      }),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      const count =
        typeof apiJson.count === 'number'
          ? apiJson.count
          : Array.isArray(apiJson.data)
          ? apiJson.data.length
          : 0;
      return { success: true, approvedCount: count };
    }
    return { success: false, approvedCount: 0 };
  } catch (err) {
    console.error('[HOD Service] Exception during batchApproveDepartmentTimesheets:', err);
    return { success: false, approvedCount: 0 };
  }
}

/**
 * One-Click Revise & Resubmit for a rejected timesheet claim strictly via PATCH /api/requests.
 * Zero direct client-Supabase fallback.
 */
export async function resubmitTimesheet(
  id: string,
  data: {
    hours?: number;
    course_code?: string;
    session_type?: string;
    notes?: string;
    date?: string;
    department?: string;
    department_id?: string;
    is_special_condition?: boolean;
    special_condition_reason?: string;
  },
  _actor?: { id?: string; name?: string; email?: string; role?: string }
): Promise<{ success: boolean; error?: string; timesheet?: Timesheet }> {
  try {
    const apiRes = await fetch('/api/requests', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        action: 'RESUBMIT',
        ...data,
      }),
    });
    const apiJson = await apiRes.json().catch(() => null);
    if (apiRes.ok && apiJson?.success) {
      const updatedRow = Array.isArray(apiJson.data) ? apiJson.data[0] : apiJson.data;
      return { success: true, timesheet: updatedRow as Timesheet };
    }
    return {
      success: false,
      error: apiJson?.error || `Resubmission failed (HTTP ${apiRes.status})`,
    };
  } catch (err) {
    console.error('[HOD Service] Exception during resubmitTimesheet:', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Resubmission failed',
    };
  }
}
