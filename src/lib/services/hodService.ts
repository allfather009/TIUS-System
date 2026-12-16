import { createClient } from '@/lib/supabase/client';
import { Timesheet, UniversityUser } from '@/types/database';
import { isDateInLockedPayrollCycle, getPayrollSettings } from './payrollSettingsService';
import {
  formatPayrollCycleKey,
  getActiveTIUPayrollCycle,
  getPreviousAndActiveSubmissionBounds,
  getUniversityWeekBounds,
  isUniversityWeekend,
  normalizeToBaghdadDateOnly,
} from '@/lib/utils';
import { recordAuditLog, resolveClientActor } from './auditService';
import { resolveSmartApprovalRouting } from './hierarchyService';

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
    console.log('[HOD Service] Fetching teachers for department_ids:', ids);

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
      // 1. Check managed_department_ids (array of up to 2 departments)
      if (hodOrDepartments.managed_department_ids && Array.isArray(hodOrDepartments.managed_department_ids) && hodOrDepartments.managed_department_ids.length > 0) {
        departmentIds.push(...hodOrDepartments.managed_department_ids.filter(Boolean));
      }
      // 2. Check department_ids (legacy array)
      if (departmentIds.length === 0 && hodOrDepartments.department_ids && Array.isArray(hodOrDepartments.department_ids)) {
        departmentIds.push(...hodOrDepartments.department_ids.filter(Boolean));
      }
      // 3. Check primary department_id
      if (departmentIds.length === 0 && hodOrDepartments.department_id) {
        departmentIds.push(hodOrDepartments.department_id);
      }
      // 4. Check relational department_heads table if still empty
      if (departmentIds.length === 0 && hodOrDepartments.id) {
        const { data: deptHeads } = await supabase
          .from('department_heads')
          .select('department_id')
          .eq('user_id', hodOrDepartments.id);
        if (deptHeads && deptHeads.length > 0) {
          departmentIds.push(...deptHeads.map((dh: { department_id: string }) => dh.department_id).filter(Boolean));
        }
      }
    } else if (typeof hodOrDepartments === 'string') {
      const val = hodOrDepartments.trim();
      if (val) {
        // Check department_heads table
        const { data: deptHeads } = await supabase
          .from('department_heads')
          .select('department_id')
          .eq('user_id', val);
        if (deptHeads && deptHeads.length > 0) {
          departmentIds.push(...deptHeads.map((dh: { department_id: string }) => dh.department_id).filter(Boolean));
        } else {
          // Check if user has managed_department_ids or department_id in users
          const { data: userRow } = await supabase
            .from('users')
            .select('department_id, managed_department_ids, department_ids')
            .eq('id', val)
            .maybeSingle();

          if (userRow?.managed_department_ids && Array.isArray(userRow.managed_department_ids) && userRow.managed_department_ids.length > 0) {
            departmentIds.push(...userRow.managed_department_ids.filter(Boolean));
          } else if (userRow?.department_id) {
            departmentIds.push(userRow.department_id);
          } else {
            // Assume val is department_id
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
 * Filters for timesheets where the Teacher's department_id matches the logged-in HOD's department_id(s).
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
    console.log('[HOD Service] Fetching department timesheets for department_ids:', ids);

    // Disambiguate foreign key via !timesheets_teacher_id_fkey and fetch submitter + dean approver details
    let query = supabase
      .from('timesheets')
      .select('*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status, closed_at), teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles)')
      .order('created_at', { ascending: false })
      .order('date', { ascending: false });

    // Resolve teacher IDs for the given departments
    let teacherIds: string[] = (_teachersList || []).map((t) => t.id).filter(Boolean);
    if (teacherIds.length === 0) {
      const fetchedTeachers = await getDepartmentTeachers(ids);
      teacherIds = fetchedTeachers.map((t) => t.id).filter(Boolean);
    }

    const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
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
 * Fetch pending teacher requests specifically matching status = 'PENDING_HOD_APPROVAL'
 * and filtering where the timesheet's or teacher's department matches the logged-in HOD's department(s).
 */
export async function getPendingTeacherRequests(
  departmentId: string | string[],
  departmentNames?: string | string[]
): Promise<Timesheet[]> {
  const ids = Array.isArray(departmentId) ? departmentId.filter(Boolean) : [departmentId].filter(Boolean);
  if (ids.length === 0) return [];

  try {
    const supabase = createClient();
    console.log('[HOD Service] Fetching pending requests for department_ids:', ids);

    let query = supabase
      .from('timesheets')
      .select('*, teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id)')
      .in('status', ['PENDING', 'PENDING_HOD_APPROVAL'])
      .order('created_at', { ascending: false })
      .order('date', { ascending: false });

    const fetchedTeachers = await getDepartmentTeachers(ids);
    const teacherIds = fetchedTeachers.map((t) => t.id).filter(Boolean);

    const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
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
 * Insert a new Extra Hours request / timesheet record with status PENDING and submitted_by_id set.
 * HoDs create requests on behalf of teachers or themselves.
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
  // Primary path: Route through /api/requests so server-side smart dual Dean+HoD routing, RLS, and audit logs apply
  if (typeof window !== 'undefined') {
    try {
      const apiRes = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const contentType = apiRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const apiJson = await apiRes.json();
        if (apiRes.ok && apiJson?.success && apiJson?.data) {
          return {
            success: true,
            timesheet: apiJson.data as Timesheet,
            request: apiJson.data as Timesheet,
          };
        }
        return {
          success: false,
          error: apiJson?.error || 'Failed to create request/timesheet',
        };
      }
    } catch (apiErr) {
      console.warn('[HOD Service] /api/requests POST unavailable, falling back to direct client:', apiErr);
    }
  }

  // Validate against active-cycle Finance freeze (never block prior-cycle dates when active cycle is open)
  const activeSettings = await getPayrollSettings();
  if (activeSettings?.is_locked) {
    return {
      success: false,
      error: `Submission blocked: The active payroll cycle (${activeSettings.cycle_name || 'Current Cycle'}) is currently locked by Finance.`,
    };
  }
  // Enforce current + 1 previous cycle date bounds (no future dates, max 1 cycle back)
  const cleanSubmitDate = normalizeToBaghdadDateOnly(data.date);
  const submitBounds = getPreviousAndActiveSubmissionBounds();
  if (!cleanSubmitDate || cleanSubmitDate > submitBounds.maxDate || cleanSubmitDate < submitBounds.minDate) {
    return {
      success: false,
      error: `Teaching date must fall between ${submitBounds.minDate} and ${submitBounds.maxDate}.`,
    };
  }

  try {
    const supabase = createClient();

    // Weekend Validation (Friday & Saturday are official university weekend)
    if (isUniversityWeekend(cleanSubmitDate)) {
      return {
        success: false,
        error: 'Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).',
      };
    }

    // Cumulative Weekly Extra Hours Cap Validation (Sunday to Saturday)
    try {
      const weekRange = getUniversityWeekBounds(data.date);
      const { data: teacherRow } = await supabase
        .from('users')
        .select('max_weekly_hours')
        .eq('id', data.teacher_id)
        .maybeSingle();

      const teacherCap =
        teacherRow?.max_weekly_hours != null ? Number(teacherRow.max_weekly_hours) : 8.0;

      const { data: weekRecords } = await supabase
        .from('timesheets')
        .select('hours')
        .eq('teacher_id', data.teacher_id)
        .gte('date', weekRange.startDate)
        .lte('date', weekRange.endDate)
        .not('status', 'in', '("REJECTED","REJECTED_BY_DEAN","EXPIRED")');

      const existingWeeklySum = (weekRecords || []).reduce(
        (sum, item) => sum + Number(item.hours || 0),
        0
      );

      const projectedTotal = existingWeeklySum + Number(data.hours || 0);
      const isSpecial = Boolean(data.is_special_condition);
      const specialReason = (data.special_condition_reason || '').trim();

      if (projectedTotal > teacherCap && (!isSpecial || !specialReason)) {
        return {
          success: false,
          error: `Weekly extra hours limit exceeded: Teacher has already logged ${existingWeeklySum} hrs for ${weekRange.label}. Adding ${data.hours} hrs brings the total to ${projectedTotal} hrs, exceeding the ${teacherCap} hrs weekly limit. An authorized Special Exception and Justification Reason are mandatory.`,
        };
      }
    } catch (capErr) {
      console.error('[HOD Service] Weekly cap validation error:', capErr);
    }

    let courseActivity = (data.course_activity || '').trim();
    if (!courseActivity) {
      courseActivity = `${data.course_code || 'GEN'} - ${data.session_type || 'Instructional Extra Session'}`;
    }
    const submitterId = data.submitted_by_id || data.hod_id || data.teacher_id;

    const targetDeptId = data.department_id || null;
    const smartRouting = await resolveSmartApprovalRouting({
      departmentId: targetDeptId,
      submittedById: submitterId,
      teacherId: data.teacher_id,
      client: supabase,
    });
    const initialStatus = smartRouting.status;

    const { data: activeCycleRow } = await supabase
      .from('billing_cycles')
      .select('id')
      .eq('status', 'ACTIVE')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const activeCycle = getActiveTIUPayrollCycle();
    const activeCycleKey = formatPayrollCycleKey(activeCycle.startDate, activeCycle.endDate);

    const newRecord: Record<string, any> = {
      teacher_id: data.teacher_id,
      submitted_by_id: submitterId,
      hod_id: submitterId,
      date: data.date,
      hours: Number(data.hours),
      status: initialStatus,
      billing_cycle_id: activeCycleRow?.id || null,
      payroll_cycle: activeCycleKey,
      dean_approved_by: smartRouting.deanApprovedBy,
      dean_approved_at: smartRouting.deanApprovedAt,
      dean_endorsement_note: smartRouting.deanEndorsementNote,
      course_code: data.course_code || 'GEN',
      session_type: data.session_type || 'Instructional Extra Session',
      notes: data.notes || '',
      course_activity: courseActivity,
      is_special_condition: Boolean(data.is_special_condition),
      special_condition_reason: data.is_special_condition ? (data.special_condition_reason || null) : null,
    };

    if (data.department) {
      newRecord.department = data.department;
    }
    if (data.department_id) {
      newRecord.department_id = data.department_id;
    }

    const { data: inserted, error } = await supabase
      .from('timesheets')
      .insert([newRecord])
      .select('*, teacher:users!timesheets_teacher_id_fkey(*), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email)')
      .maybeSingle();

    if (error) {
      console.error('[HOD Service] Insert timesheet/request failed:', error.message || error);
      return { success: false, error: error.message };
    }

    if (inserted) {
      try {
        const teacherName = (inserted as any).teacher?.name || 'Faculty Member';
        const course = inserted.course_code || data.course_code || 'GEN';
        const hrs = Number(inserted.hours) || 0;
        const submitterName = (inserted as any).submitted_by?.name || 'Head of Department';
        const submitterEmail = (inserted as any).submitted_by?.email || null;
        const resolvedActor = resolveClientActor({
          id: submitterId,
          name: submitterName,
          email: submitterEmail,
          role: 'HOD',
        });

        recordAuditLog({
          action_type: 'REQUEST_SUBMITTED',
          action: 'REQUEST_SUBMITTED',
          category: 'WORKFLOW',
          entity_type: 'timesheet',
          entity_id: inserted.id,
          actor_id: resolvedActor.id,
          actor_name: resolvedActor.name,
          actor_email: resolvedActor.email,
          actor_role: resolvedActor.role,
          target_label: `${teacherName} (${course} • ${hrs.toFixed(1)} hrs)`,
          summary: `Submitted ${hrs.toFixed(1)} hrs for ${teacherName} (${course})`,
          old_values: {},
          new_values: {
            status: 'PENDING',
            hours: hrs,
            course_code: course,
            teacher_id: inserted.teacher_id,
            date: inserted.date,
          },
        });
      } catch (auditErr) {
        console.warn('[HOD Service] Audit log notice:', auditErr);
      }
    }

    return {
      success: true,
      timesheet: inserted as Timesheet,
      request: inserted as Timesheet,
    };
  } catch (err) {
    console.error('[HOD Service] Exception during createTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Failed to create request/timesheet' };
  }
}

/**
 * Export createRequest alias matching Phase 1 spec
 */
export const createRequest = createTimesheet;

/**
 * Update an existing timesheet record in Supabase
 */
export async function updateTimesheet(
  id: string,
  updates: Partial<Timesheet>
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createClient();

    // Enforce current + 1 previous cycle date bounds if date is being edited
    if (updates.date) {
      const cleanDate = normalizeToBaghdadDateOnly(updates.date);
      const bounds = getPreviousAndActiveSubmissionBounds();
      if (!cleanDate || cleanDate > bounds.maxDate || cleanDate < bounds.minDate) {
        return {
          success: false,
          error: `Teaching date must fall between ${bounds.minDate} and ${bounds.maxDate}.`,
        };
      }
      if (isUniversityWeekend(cleanDate)) {
        return {
          success: false,
          error: 'Friday and Saturday are official university weekend days.',
        };
      }
    }

    // Never allow client-side edits to overwrite payroll_cycle
    const safeUpdates = { ...updates };
    delete (safeUpdates as Partial<Timesheet>).payroll_cycle;

    const { error } = await supabase
      .from('timesheets')
      .update({
        ...safeUpdates,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      console.error('[HOD Service] Update timesheet failed:', error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err) {
    console.error('[HOD Service] Exception during updateTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Update failed' };
  }
}

/**
 * Delete a timesheet record by ID
 */
export async function deleteTimesheet(
  id: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('timesheets')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('[HOD Service] Delete timesheet failed:', error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err) {
    console.error('[HOD Service] Exception during deleteTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Delete failed' };
  }
}

/**
 * Approve an individual timesheet request (sets status to APPROVED and records hod_id)
 */
export async function approveTimesheet(
  id: string,
  hodId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createClient();

    // Fetch timesheet with teacher and cycle before update
    const { data: targetTs } = await supabase
      .from('timesheets')
      .select('*, billing_cycle:billing_cycles(id, status), teacher:users!timesheets_teacher_id_fkey(name)')
      .eq('id', id)
      .maybeSingle();

    // Only block if Finance has locked the current active cycle (never expire or block past teaching dates)
    const activeApproveSettings = await getPayrollSettings();
    if (activeApproveSettings?.is_locked) {
      return {
        success: false,
        error: `Approval blocked: The active payroll cycle (${activeApproveSettings.cycle_name || 'Current Cycle'}) is currently locked by Finance.`,
      };
    }

    // Historical Rate Locking: snapshot locked_rate_iqd and locked_exchange_rate
    let snapshotRateIQD: number | undefined;
    let snapshotExchangeRate: number | undefined;

    if (!targetTs?.locked_rate_iqd || Number(targetTs.locked_rate_iqd) <= 0) {
      const [ratesRes, settingsRes] = await Promise.all([
        supabase.from('academic_rates').select('title, hourly_rate_iqd, hourly_rate'),
        supabase.from('system_settings').select('exchange_rate').limit(1).maybeSingle(),
      ]);
      const dbRates = ratesRes.data || [];
      const rawEx = Number(settingsRes.data?.exchange_rate || 152000);
      snapshotExchangeRate = rawEx >= 10000 ? rawEx / 100 : rawEx > 0 ? rawEx : 1520;

      const teacherTitle = (targetTs as any)?.teacher?.academic_title || 'Lecturer';
      const matchedRate = dbRates.find(
        (r) => r.title && r.title.toLowerCase().trim() === teacherTitle.toLowerCase().trim()
      );
      snapshotRateIQD = matchedRate?.hourly_rate_iqd
        ? Number(matchedRate.hourly_rate_iqd)
        : matchedRate?.hourly_rate
        ? Math.round(Number(matchedRate.hourly_rate) * snapshotExchangeRate)
        : 17000;
    }

    const now = new Date().toISOString();
    const updatePayload: Record<string, any> = {
      status: 'APPROVED',
      hod_id: hodId,
      approved_at: now,
      updated_at: now,
    };
    if (snapshotRateIQD !== undefined) {
      updatePayload.locked_rate_iqd = snapshotRateIQD;
      updatePayload.locked_exchange_rate = snapshotExchangeRate;
    }

    const { error } = await supabase
      .from('timesheets')
      .update(updatePayload)
      .eq('id', id);

    if (error) {
      console.error('[HOD Service] Approve timesheet failed:', error);
      return { success: false, error: error.message };
    }

    try {
      const teacherName = (targetTs as any)?.teacher?.name || 'Faculty Member';
      const course = targetTs?.course_code || 'GEN';
      const hrs = Number(targetTs?.hours) || 0;
      const resolvedActor = resolveClientActor({ id: hodId, role: 'HOD' });

      recordAuditLog({
        action_type: 'STATUS_APPROVED',
        action: 'STATUS_APPROVED',
        category: 'WORKFLOW',
        entity_type: 'timesheet',
        entity_id: id,
        actor_id: resolvedActor.id,
        actor_name: resolvedActor.name,
        actor_email: resolvedActor.email,
        actor_role: resolvedActor.role,
        target_label: `${teacherName} (${course} • ${hrs.toFixed(1)} hrs)`,
        summary: `Status: Pending → Approved (${teacherName} • ${course} • ${hrs.toFixed(1)} hrs)`,
        old_values: { status: 'PENDING' },
        new_values: { status: 'APPROVED', hours: hrs, course },
      });
    } catch {}

    return { success: true };
  } catch (err) {
    console.error('[HOD Service] Exception during approveTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Approve failed' };
  }
}

/**
 * Reject an individual timesheet request (sets status to REJECTED)
 */
export async function rejectTimesheet(
  id: string,
  hodId: string,
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createClient();
    const { data: targetTs } = await supabase
      .from('timesheets')
      .select('*, teacher:users!timesheets_teacher_id_fkey(name)')
      .eq('id', id)
      .maybeSingle();

    const cleanNotes = (targetTs?.notes || '')
      .replace(/\[Rejected by (?:Coordinator|HoD):[^\]]*\]/gi, '')
      .trim();

    const { error } = await supabase
      .from('timesheets')
      .update({
        status: 'REJECTED',
        hod_id: hodId,
        rejection_reason: reason || null,
        notes: cleanNotes || undefined,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      console.error('[HOD Service] Reject timesheet failed:', error);
      return { success: false, error: error.message };
    }

    try {
      const teacherName = (targetTs as any)?.teacher?.name || 'Faculty Member';
      const course = targetTs?.course_code || 'GEN';
      const hrs = Number(targetTs?.hours) || 0;
      const resolvedActor = resolveClientActor({ id: hodId, role: 'HOD' });

      recordAuditLog({
        action_type: 'STATUS_REJECTED',
        action: 'STATUS_REJECTED',
        category: 'WORKFLOW',
        entity_type: 'timesheet',
        entity_id: id,
        actor_id: resolvedActor.id,
        actor_name: resolvedActor.name,
        actor_email: resolvedActor.email,
        actor_role: resolvedActor.role,
        target_label: `${teacherName} (${course} • ${hrs.toFixed(1)} hrs)`,
        summary: `Status: Pending → Rejected (${teacherName} • ${course} • ${hrs.toFixed(1)} hrs) - Reason: ${reason || 'No reason specified'}`,
        old_values: { status: 'PENDING' },
        new_values: { status: 'REJECTED', hours: hrs, course, rejection_reason: reason || null },
      });
    } catch {}

    return { success: true };
  } catch (err) {
    console.error('[HOD Service] Exception during rejectTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Reject failed' };
  }
}

/**
 * Batch approve all PENDING and PENDING_HOD_APPROVAL timesheets in this department
 */
export async function batchApproveDepartmentTimesheets(
  departmentId: string | string[],
  hodId: string
): Promise<{ success: boolean; approvedCount: number }> {
  const teachers = await getDepartmentTeachers(departmentId);
  const teacherIds = teachers.map((t) => t.id);

  if (teacherIds.length === 0) {
    return { success: true, approvedCount: 0 };
  }

  try {
    const supabase = createClient();
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('timesheets')
      .update({ status: 'APPROVED', hod_id: hodId, approved_at: now, updated_at: now })
      .in('teacher_id', teacherIds)
      .in('status', ['PENDING', 'PENDING_HOD_APPROVAL'])
      .select();

    if (error) {
      console.error('[HOD Service] Batch approval failed:', error);
      return { success: false, approvedCount: 0 };
    }

    return { success: true, approvedCount: data?.length || 0 };
  } catch (err) {
    console.error('[HOD Service] Exception during batchApproveDepartmentTimesheets:', err);
    return { success: false, approvedCount: 0 };
  }
}

/**
 * One-Click Revise & Resubmit for a rejected timesheet claim.
 * Resets status to PENDING, clears rejection notes, updates fields, and logs REQUEST_RESUBMITTED in audit_logs.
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
  actor?: { id?: string; name?: string; email?: string; role?: string }
): Promise<{ success: boolean; error?: string; timesheet?: Timesheet }> {
  if (typeof window !== 'undefined') {
    try {
      const apiRes = await fetch('/api/requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          action: 'RESUBMIT',
          ...data,
          reviewer_id: actor?.id,
          actor_id: actor?.id,
        }),
      });
      const contentType = apiRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const apiJson = await apiRes.json();
        if (apiRes.ok && apiJson?.success) {
          const updatedRow = Array.isArray(apiJson.data) ? apiJson.data[0] : apiJson.data;
          return { success: true, timesheet: updatedRow as Timesheet };
        }
        return {
          success: false,
          error: apiJson?.error || 'Resubmission failed',
        };
      }
    } catch (apiErr) {
      console.warn('[HOD Service] /api/requests PATCH resubmit unavailable, falling back:', apiErr);
    }
  }

  try {
    const supabase = createClient();

    // Verify existing claim
    const { data: existingTs, error: fetchErr } = await supabase
      .from('timesheets')
      .select('*, billing_cycle:billing_cycles(id, status), teacher:users!timesheets_teacher_id_fkey(*)')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existingTs) {
      return { success: false, error: 'Timesheet claim not found.' };
    }

    const targetDate = data.date || existingTs.date;

    // Only block if Finance has locked the current active cycle (never expire or block prior-cycle dates)
    const activeResubmitSettings = await getPayrollSettings();
    if (activeResubmitSettings?.is_locked) {
      return {
        success: false,
        error: `Resubmission blocked: The active payroll cycle (${activeResubmitSettings.cycle_name || 'Current Cycle'}) is currently locked by Finance.`,
      };
    }

    // Check weekend
    if (targetDate && isUniversityWeekend(targetDate)) {
      return {
        success: false,
        error: 'Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).',
      };
    }

    const cleanNotes = (data.notes !== undefined ? data.notes : (existingTs.notes || ''))
      .replace(/\[Rejected by Coordinator:[^\]]*\]/g, '')
      .replace(/\[Rejected by Dean:[^\]]*\]/g, '')
      .replace(/\[Rejected by HoD:[^\]]*\]/g, '')
      .trim();
    const now = new Date().toISOString();

    const targetDeptId = data.department_id || existingTs.department_id || existingTs.teacher?.department_id || null;
    const resubmitRouting = await resolveSmartApprovalRouting({
      departmentId: targetDeptId,
      submittedById: actor?.id || existingTs.submitted_by_id || null,
      teacherId: existingTs.teacher_id,
      client: supabase,
    });
    const resubmitStatus = resubmitRouting.status;

    const isCoordRejection =
      existingTs.rejected_by_role === 'COORDINATOR' ||
      Boolean(existingTs.previous_coordinator_rejection_reason) ||
      (Boolean(existingTs.rejection_reason) && existingTs.rejected_by_role !== 'DEAN');

    const updatePayload: Record<string, any> = {
      status: resubmitStatus,
      approved_at: null,
      dean_approved_by: resubmitRouting.deanApprovedBy,
      dean_approved_at: resubmitRouting.deanApprovedAt,
      dean_endorsement_note: resubmitRouting.deanEndorsementNote,
      rejection_reason: null,
      updated_at: now,
      date: targetDate,
      hours: data.hours !== undefined ? Number(data.hours) : Number(existingTs.hours),
      course_code: (data.course_code || existingTs.course_code || 'GEN').trim().toUpperCase(),
      session_type: data.session_type || existingTs.session_type || 'Instructional Extra Session',
      notes: cleanNotes,
    };

    if (isCoordRejection) {
      updatePayload.was_rejected_by_coordinator = true;
      updatePayload.previous_coordinator_rejection_reason =
        existingTs.rejection_reason || existingTs.previous_coordinator_rejection_reason;
      updatePayload.previous_coordinator_rejected_at =
        existingTs.previous_coordinator_rejected_at || existingTs.updated_at || now;
    }

    if (data.department) updatePayload.department = data.department;
    if (data.department_id) updatePayload.department_id = data.department_id;
    if (data.is_special_condition !== undefined) {
      updatePayload.is_special_condition = Boolean(data.is_special_condition);
      updatePayload.special_condition_reason = data.is_special_condition ? (data.special_condition_reason || null) : null;
    }

    const { data: updated, error: updateErr } = await supabase
      .from('timesheets')
      .update(updatePayload)
      .eq('id', id)
      .select('*, teacher:users!timesheets_teacher_id_fkey(*), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email)')
      .single();

    if (updateErr) {
      console.error('[HOD Service] Resubmit update failed:', updateErr);
      return { success: false, error: updateErr.message };
    }

    // Audit Logging: REQUEST_RESUBMITTED
    try {
      const teacherName = (updated as any)?.teacher?.name || 'Faculty Member';
      const course = updated.course_code || 'GEN';
      const hrs = Number(updated.hours) || 0;
      const resolvedActor = resolveClientActor({
        id: actor?.id || updated.submitted_by_id || updated.hod_id,
        name: actor?.name,
        email: actor?.email,
        role: actor?.role || 'HOD',
      });

      recordAuditLog({
        action_type: 'REQUEST_RESUBMITTED',
        action: 'REQUEST_RESUBMITTED',
        category: 'WORKFLOW',
        entity_type: 'timesheet',
        entity_id: id,
        actor_id: resolvedActor.id,
        actor_name: resolvedActor.name,
        actor_email: resolvedActor.email,
        actor_role: resolvedActor.role,
        target_label: `${teacherName} (${course} • ${hrs.toFixed(1)} hrs)`,
        summary: `Request Resubmitted: Rejected → Pending Coordinator Review (${teacherName} • ${course} • ${hrs.toFixed(1)} hrs)`,
        old_values: { status: 'REJECTED' },
        new_values: { status: 'PENDING', hours: hrs, course },
      });
    } catch (auditErr) {
      console.warn('[HOD Service] Resubmit audit error:', auditErr);
    }

    return { success: true, timesheet: updated as Timesheet };
  } catch (err) {
    console.error('[HOD Service] Exception during resubmitTimesheet:', err);
    return { success: false, error: err instanceof Error ? err.message : 'Resubmission failed' };
  }
}
