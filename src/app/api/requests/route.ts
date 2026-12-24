import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  getBaghdadDateStr,
  getPayrollCycleKeyForDate,
  getPreviousAndActiveSubmissionBounds,
  getUniversityWeekBounds,
  isUniversityWeekend,
  normalizeToBaghdadDateOnly,
} from '@/lib/utils';
import { resolveServerActivePayrollCycle } from '@/lib/services/serverBillingCycleService';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { resolveSmartApprovalRouting } from '@/lib/services/hierarchyService';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
  VerifiedServerSession,
} from '@/lib/auth/session';
import {
  CanonicalRateTier,
  resolveCanonicalHourlyRateIqd,
} from '@/lib/services/rateService';
import { getIqdPerUsd } from '@/lib/utils/currency';
import { UserRole } from '@/types/database';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const TIMESHEET_SELECT =
  '*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status, closed_at), teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles, academic_title)';

const EXCLUDED_WEEKLY_CAP_STATUSES =
  '("REJECTED","REJECTED_BY_DEAN","REJECTED_BY_HOD","REJECTED_BY_COORDINATOR","EXPIRED","ARCHIVED")';

const IMMUTABLE_CLAIM_STATUSES = new Set(['PAID', 'APPROVED', 'EXPIRED']);

async function authorizeDeanFacultyAccess(
  admin: ReturnType<typeof createAdminClient>,
  session: VerifiedServerSession,
  targetFacultyIds: string[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const roles = session.user.roles;
  if (roles.includes('SUPER_ADMIN')) {
    return { ok: true };
  }

  if (!hasEffectivePermission(session, 'can_review_dean_requests')) {
    return {
      ok: false,
      error:
        'Forbidden: You do not have permission to review or endorse Dean requests (can_review_dean_requests).',
    };
  }

  if (targetFacultyIds.length === 0) {
    return {
      ok: false,
      error: 'Forbidden: No authorized faculty resolved for target claims.',
    };
  }

  const canViewAllDepts = hasEffectivePermission(session, 'can_view_all_departments');
  const isDean = roles.includes('DEAN');
  const isCoordinator = roles.includes('COORDINATOR');

  if (isDean && !canViewAllDepts) {
    const { data: facList } = await admin.from('faculties').select('id, dean_user_id');
    for (const facId of targetFacultyIds) {
      const facRecord = (facList || []).find((f) => f.id === facId);
      const isDeanOfFac =
        session.user.managed_faculty_id === facId ||
        facRecord?.dean_user_id === session.user.id;
      if (!isDeanOfFac) {
        return {
          ok: false,
          error: 'Forbidden: Requested faculty is outside your assigned Dean jurisdiction.',
        };
      }
    }
    return { ok: true };
  }

  if (isCoordinator && !isDean && !canViewAllDepts) {
    const { data: sysSettings } = await admin
      .from('system_settings')
      .select('acting_dean_coverage_enabled, acting_dean_covered_faculty_ids')
      .limit(1)
      .maybeSingle();

    const coverageEnabled = sysSettings?.acting_dean_coverage_enabled === true;
    const coveredIds = Array.isArray(sysSettings?.acting_dean_covered_faculty_ids)
      ? sysSettings.acting_dean_covered_faculty_ids
      : [];

    for (const facId of targetFacultyIds) {
      if (!coverageEnabled || !coveredIds.includes(facId)) {
        return {
          ok: false,
          error:
            'Forbidden: Acting Dean coverage is not active for this faculty.',
        };
      }
    }
    return { ok: true };
  }

  if (canViewAllDepts) {
    return { ok: true };
  }

  const { data: callerRow } = await admin
    .from('users')
    .select('department_id, department_ids, managed_department_ids')
    .eq('id', session.user.id)
    .maybeSingle();

  const userDeptIds = Array.from(
    new Set(
      [
        session.user.department_id,
        ...session.user.managed_department_ids,
        callerRow?.department_id,
        ...(Array.isArray(callerRow?.department_ids) ? callerRow.department_ids : []),
        ...(Array.isArray(callerRow?.managed_department_ids)
          ? callerRow.managed_department_ids
          : []),
      ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    )
  );

  if (userDeptIds.length === 0) {
    return {
      ok: false,
      error: 'Forbidden: You have no department affiliation to resolve faculty jurisdiction.',
    };
  }

  const { data: userDepts } = await admin
    .from('departments')
    .select('id, faculty_id')
    .in('id', userDeptIds);

  const allowedFacultyIds = new Set<string>(
    (userDepts || [])
      .map((d) => d.faculty_id)
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
  );

  for (const facId of targetFacultyIds) {
    if (!allowedFacultyIds.has(facId)) {
      return {
        ok: false,
        error: 'Forbidden: Requested faculty is outside your department faculty scope.',
      };
    }
  }

  return { ok: true };
}

function getTeacherDepartmentIds(teacher?: {
  department_id?: string | null;
  department_ids?: string[] | null;
} | null): string[] {
  if (!teacher) return [];
  return Array.from(
    new Set(
      [
        teacher.department_id,
        ...(Array.isArray(teacher.department_ids) ? teacher.department_ids : []),
      ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    )
  );
}

function teacherBelongsToDepartment(
  teacher: { department_id?: string | null; department_ids?: string[] | null } | null | undefined,
  deptId: string | null | undefined
): boolean {
  if (!teacher || !deptId) return false;
  return getTeacherDepartmentIds(teacher).includes(deptId);
}

function cleanRejectionNotes(notes: string): string {
  return notes
    .replace(/\[Rejected by Coordinator:[^\]]*\]/gi, '')
    .replace(/\[Rejected by Dean:[^\]]*\]/gi, '')
    .replace(/\[Rejected by HoD:[^\]]*\]/gi, '')
    .trim();
}

/**
 * POST /api/requests
 * Creates an extra hours request.
 * Strictly restricted to HOD or SUPER_ADMIN.
 */
export async function POST(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    const isSuperAdmin = session.user.roles.includes('SUPER_ADMIN');
    const isHod = session.user.roles.includes('HOD');

    if (!isHod && !isSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Under institutional policy, single-role Teachers, Deans, Vice Deans, IT Admins, Accountants, and Coordinators cannot submit requests. Requests must be submitted exclusively by Heads of Department (HOD) or Super Administrators.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request body: expected a JSON object.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const body = rawBody as Record<string, unknown>;
    const admin = createAdminClient();

    // Strictly derive submitter identity from verified server session
    const submittedById = session.user.id;
    const targetTeacherId =
      typeof body.teacher_id === 'string' && body.teacher_id.trim()
        ? body.teacher_id.trim()
        : typeof body.user_id === 'string' && body.user_id.trim()
        ? body.user_id.trim()
        : submittedById;

    // Validate date and hours
    const rawDate =
      typeof body.date === 'string' && body.date.trim()
        ? body.date.trim()
        : getBaghdadDateStr();
    const date = normalizeToBaghdadDateOnly(rawDate);
    const hours =
      body.hours === undefined || body.hours === null || body.hours === ''
        ? NaN
        : Number(body.hours);

    if (!date) {
      return NextResponse.json(
        { success: false, error: 'Invalid teaching date format. Expected YYYY-MM-DD.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!Number.isFinite(hours) || hours <= 0) {
      return NextResponse.json(
        { success: false, error: 'Invalid extra hours quantity: Hours must be greater than 0.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Fetch target teacher profile
    const { data: teacherProfile, error: teacherErr } = await admin
      .from('users')
      .select('id, name, max_weekly_hours, department_id, department_ids, is_active')
      .eq('id', targetTeacherId)
      .maybeSingle();

    if (teacherErr || !teacherProfile) {
      return NextResponse.json(
        { success: false, error: 'Target faculty member not found in university directory.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    // Resolve target department
    let targetDeptId =
      typeof body.department_id === 'string' && body.department_id.trim()
        ? body.department_id.trim()
        : null;

    if (!targetDeptId && typeof body.department === 'string' && body.department.trim()) {
      const { data: matchedDept } = await admin
        .from('departments')
        .select('id')
        .ilike('name', body.department.trim())
        .limit(1)
        .maybeSingle();
      if (matchedDept?.id) {
        targetDeptId = matchedDept.id;
      }
    }

    if (!targetDeptId) {
      targetDeptId =
        (isHod ? session.user.managed_department_ids[0] : null) ||
        teacherProfile.department_id ||
        session.user.department_id ||
        null;
    }

    // Scope Isolation for non-SUPER_ADMIN HOD:
    // 1. targetDeptId must be in session.user.managed_department_ids
    // 2. targetTeacher must belong to targetDeptId
    if (!isSuperAdmin) {
      if (!targetDeptId || !session.user.managed_department_ids.includes(targetDeptId)) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Heads of Department can only submit extra hours requests for departments they manage.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      if (!teacherBelongsToDepartment(teacherProfile, targetDeptId)) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: The selected faculty member does not belong to your managed department.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    // Resolve authoritative server-side active cycle & enforce lock/bounds
    const serverCycle = await resolveServerActivePayrollCycle(admin);
    if (serverCycle.settings.is_locked && !isSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: `Submission blocked: The active payroll cycle (${serverCycle.activeCycle.label}) is currently locked by Finance.`,
        },
        { status: 423, headers: NO_CACHE_HEADERS }
      );
    }

    const submissionBounds = getPreviousAndActiveSubmissionBounds(undefined, {
      startDate: serverCycle.activeCycle.startDate,
      endDate: serverCycle.activeCycle.endDate,
      label: serverCycle.activeCycle.label,
    });

    if (date > submissionBounds.maxDate) {
      return NextResponse.json(
        {
          success: false,
          error: `Future teaching dates are not allowed. Please select a date on or before ${submissionBounds.maxDate}.`,
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (date < submissionBounds.minDate) {
      return NextResponse.json(
        {
          success: false,
          error: `Submission date (${date}) is older than the allowed submission window (${submissionBounds.previousCycle.rangeLabel} through today). Extra hours can only be submitted for the current cycle or the immediately preceding cycle.`,
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (isUniversityWeekend(date)) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Cumulative Weekly Extra Hours Cap Validation (Sunday to Saturday)
    const weekRange = getUniversityWeekBounds(date);
    const teacherCap =
      teacherProfile.max_weekly_hours != null ? Number(teacherProfile.max_weekly_hours) : 8.0;

    const { data: existingWeekRecords, error: weekRecordsError } = await admin
      .from('timesheets')
      .select('hours')
      .eq('teacher_id', targetTeacherId)
      .gte('date', weekRange.startDate)
      .lte('date', weekRange.endDate)
      .not('status', 'in', EXCLUDED_WEEKLY_CAP_STATUSES);

    if (weekRecordsError) {
      console.error('[API /api/requests] Error checking weekly tally:', weekRecordsError);
    }

    const existingWeeklySum = (existingWeekRecords || []).reduce(
      (sum, item) => sum + Number(item.hours || 0),
      0
    );

    const projectedTotal = existingWeeklySum + hours;
    const isSpecialCondition = Boolean(body.is_special_condition);
    const specialReason =
      typeof body.special_condition_reason === 'string'
        ? body.special_condition_reason.trim()
        : '';

    if (projectedTotal > teacherCap && (!isSpecialCondition || !specialReason)) {
      return NextResponse.json(
        {
          success: false,
          error: `Weekly extra hours limit exceeded: Teacher has already logged ${existingWeeklySum} hrs for this calendar week (${weekRange.label}). Adding ${hours} hrs brings the cumulative total to ${projectedTotal} hrs, exceeding the ${teacherCap} hrs weekly cap. An authorized Special Exception and Justification Reason are mandatory to submit over-cap requests.`,
          details: {
            currentWeekLogged: existingWeeklySum,
            newHours: hours,
            projectedTotal,
            maxWeeklyHours: teacherCap,
            weekRange: weekRange.label,
            startDate: weekRange.startDate,
            endDate: weekRange.endDate,
          },
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Smart 2-Stage Approval Routing (Dual Dean + HoD aware)
    const smartRouting = await resolveSmartApprovalRouting({
      departmentId: targetDeptId,
      submittedById,
      teacherId: targetTeacherId,
      submitterUser: {
        id: session.user.id,
        role: session.user.role,
        roles: session.user.roles,
        managed_faculty_id: session.user.managed_faculty_id,
      },
      client: admin,
    });
    const initialStatus = smartRouting.status;

    const courseCode = (
      typeof body.course_code === 'string' && body.course_code.trim() ? body.course_code : 'GEN'
    )
      .trim()
      .toUpperCase();
    const sessionType =
      typeof body.session_type === 'string' && body.session_type.trim()
        ? body.session_type.trim()
        : 'Instructional Extra Session';
    const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
    let courseActivity =
      typeof body.course_activity === 'string' ? body.course_activity.trim() : '';

    courseActivity = courseActivity
      .replace(/\s*[•\-]\s*Cycle\s+[^\n]+/gi, '')
      .replace(/\s*[•\-]\s*(?:Fall|Spring|Summer)\s+Semester\s+[^\n]+/gi, '')
      .replace(/\s*[•\-]\s*Active\s+Cycle[^\n]*/gi, '')
      .trim();

    if (!courseActivity) {
      const { data: matchedCourse } = await admin
        .from('courses')
        .select('name, course_name, stage:stages(name, level)')
        .or(`course_code.eq.${courseCode},code.eq.${courseCode}`)
        .limit(1)
        .maybeSingle();
      const title = matchedCourse?.course_name || matchedCourse?.name;
      const stage = (matchedCourse?.stage as { name?: string } | null)?.name;
      if (title) {
        courseActivity = `${courseCode}: ${title}${stage ? ` (${stage})` : ''}`;
      } else {
        courseActivity = `${courseCode} - ${sessionType}`;
      }
    }

    const activeBillingCycleId: string | null = serverCycle.activeCycleRow?.id || null;
    const nowIso = new Date().toISOString();

    const newRequest = {
      teacher_id: targetTeacherId,
      submitted_by_id: submittedById,
      hod_id: submittedById,
      date,
      hours,
      status: initialStatus,
      billing_cycle_id: activeBillingCycleId,
      payroll_cycle: serverCycle.activeCycleKey,
      dean_approved_by: smartRouting.deanApprovedBy,
      dean_approved_at: smartRouting.deanApprovedAt,
      dean_endorsement_note: smartRouting.deanEndorsementNote,
      course_code: courseCode,
      session_type: sessionType,
      notes,
      course_activity: courseActivity,
      department: typeof body.department === 'string' ? body.department : null,
      department_id: targetDeptId,
      is_special_condition: isSpecialCondition,
      special_condition_reason: isSpecialCondition ? specialReason || null : null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { data: inserted, error: insertError } = await admin
      .from('timesheets')
      .insert([newRequest])
      .select(TIMESHEET_SELECT)
      .maybeSingle();

    if (insertError) {
      console.error('[API /api/requests] Insert error:', insertError);
      return NextResponse.json(
        { success: false, error: insertError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    try {
      const teacherName = inserted?.teacher?.name || teacherProfile.name || 'Faculty Member';
      const course = inserted?.course_code || courseCode;
      const targetLabel = `${teacherName} (${course} • ${hours.toFixed(1)} hrs)`;
      let summary = `Submitted ${hours.toFixed(1)} hrs for ${teacherName} (${course})`;
      if (smartRouting.routingMode === 'AUTO_ENDORSED_DEAN') {
        summary = `Submitted ${hours.toFixed(1)} hrs for ${teacherName} (${course}) — Auto-endorsed (Submitter is Faculty Dean)`;
      } else if (smartRouting.routingMode === 'DEAN_HOD_SELF_SUBMISSION') {
        summary = `Submitted ${hours.toFixed(1)} hrs for ${teacherName} (${course}) — Dean/HoD Self-Submission: Stage 1 Skipped`;
      }

      await logAuditEvent({
        action_type: 'REQUEST_SUBMITTED',
        category: 'WORKFLOW',
        entity_type: 'timesheet',
        entity_id: inserted.id,
        actor_id: session.user.id,
        actor_name: session.user.name,
        actor_email: session.user.email,
        actor_role: session.user.roles.join(' + ') || session.user.role,
        target_label: targetLabel,
        summary,
        old_values: {},
        new_values: {
          status: initialStatus,
          routing_mode: smartRouting.routingMode,
          dean_endorsement_note: smartRouting.deanEndorsementNote,
          dean_approved_by: smartRouting.deanApprovedBy,
          hours,
          course_code: course,
          teacher_id: targetTeacherId,
          date,
        },
      });
    } catch (auditErr) {
      console.warn('[API /api/requests] Submission audit logging notice:', auditErr);
    }

    return NextResponse.json(
      { success: true, data: inserted },
      { status: 201, headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/requests POST] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

/**
 * PUT /api/requests
 * Edits pending/rejected claim fields while enforcing HoD scope, cycle lock, bounds, weekly cap, and PAID/APPROVED/EXPIRED immutability.
 */
export async function PUT(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    const isSuperAdmin = session.user.roles.includes('SUPER_ADMIN');
    const isHod = session.user.roles.includes('HOD');

    if (!isHod && !isSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only Heads of Department (HOD) or Super Administrators can edit extra hours requests.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request body: expected a JSON object.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const body = rawBody as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Missing request ID to update.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const { data: existingRow, error: fetchErr } = await admin
      .from('timesheets')
      .select(
        'id, teacher_id, submitted_by_id, date, hours, status, course_code, session_type, notes, department, department_id, is_special_condition, special_condition_reason, payroll_cycle, teacher:users!timesheets_teacher_id_fkey(id, name, department_id, department_ids, max_weekly_hours)'
      )
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existingRow) {
      return NextResponse.json(
        { success: false, error: 'Timesheet request not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const existingTeacher = (Array.isArray(existingRow.teacher)
      ? existingRow.teacher[0]
      : existingRow.teacher) as {
      id: string;
      name?: string | null;
      department_id?: string | null;
      department_ids?: string[] | null;
      max_weekly_hours?: number | null;
    } | null;

    const existingDeptId = existingRow.department_id || existingTeacher?.department_id || null;

    // Scope isolation for non-SUPER_ADMIN HOD
    if (!isSuperAdmin) {
      if (!existingDeptId || !session.user.managed_department_ids.includes(existingDeptId)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: You do not manage the department for this request.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      if (body.department_id !== undefined) {
        const nextDeptId = typeof body.department_id === 'string' ? body.department_id.trim() : '';
        if (!nextDeptId || !session.user.managed_department_ids.includes(nextDeptId)) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: Target department is outside your managed department scope.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
        if (!teacherBelongsToDepartment(existingTeacher, nextDeptId)) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: Target faculty member does not belong to the selected department.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
    }

    const existingStatus = String(existingRow.status || '').toUpperCase();
    if (IMMUTABLE_CLAIM_STATUSES.has(existingStatus)) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot edit a ${existingStatus} request. Finalized, approved, or expired requests are immutable.`,
        },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    const serverCycle = await resolveServerActivePayrollCycle(admin);
    if (serverCycle.settings.is_locked && !isSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: `Edit blocked: The active payroll cycle (${serverCycle.activeCycle.label}) is currently locked by Finance.`,
        },
        { status: 423, headers: NO_CACHE_HEADERS }
      );
    }

    const nextHours =
      body.hours !== undefined
        ? body.hours === null || body.hours === '' || typeof body.hours === 'boolean'
          ? NaN
          : Number(body.hours)
        : Number(existingRow.hours);

    if (!Number.isFinite(nextHours) || nextHours <= 0) {
      return NextResponse.json(
        { success: false, error: 'Invalid extra hours quantity: Hours must be greater than 0.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const nextDate =
      body.date !== undefined
        ? normalizeToBaghdadDateOnly(typeof body.date === 'string' ? body.date : null)
        : normalizeToBaghdadDateOnly(existingRow.date);

    if (!nextDate) {
      return NextResponse.json(
        { success: false, error: 'Invalid teaching date format. Expected YYYY-MM-DD.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const bounds = getPreviousAndActiveSubmissionBounds(undefined, {
      startDate: serverCycle.activeCycle.startDate,
      endDate: serverCycle.activeCycle.endDate,
      label: serverCycle.activeCycle.label,
    });

    if (nextDate > bounds.maxDate || nextDate < bounds.minDate) {
      return NextResponse.json(
        {
          success: false,
          error: `Teaching date (${nextDate}) must fall between ${bounds.minDate} and ${bounds.maxDate}.`,
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (isUniversityWeekend(nextDate)) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Weekly 8.0h/wk cap validation (excluding the row being edited)
    const weekRange = getUniversityWeekBounds(nextDate);
    const teacherCap =
      existingTeacher?.max_weekly_hours != null ? Number(existingTeacher.max_weekly_hours) : 8.0;

    const { data: weekRecords } = await admin
      .from('timesheets')
      .select('hours')
      .eq('teacher_id', existingRow.teacher_id)
      .neq('id', existingRow.id)
      .gte('date', weekRange.startDate)
      .lte('date', weekRange.endDate)
      .not('status', 'in', EXCLUDED_WEEKLY_CAP_STATUSES);

    const existingWeeklySum = (weekRecords || []).reduce(
      (sum, item) => sum + Number(item.hours || 0),
      0
    );
    const projectedTotal = existingWeeklySum + nextHours;

    const nextIsSpecial =
      body.is_special_condition !== undefined
        ? Boolean(body.is_special_condition)
        : Boolean(existingRow.is_special_condition);
    const nextSpecialReason =
      body.special_condition_reason !== undefined
        ? typeof body.special_condition_reason === 'string'
          ? body.special_condition_reason.trim()
          : ''
        : typeof existingRow.special_condition_reason === 'string'
        ? existingRow.special_condition_reason.trim()
        : '';

    if (projectedTotal > teacherCap && (!nextIsSpecial || !nextSpecialReason)) {
      return NextResponse.json(
        {
          success: false,
          error: `Weekly extra hours limit exceeded: Teacher already has ${existingWeeklySum} hrs in ${weekRange.label}. Editing this claim to ${nextHours} hrs brings the weekly total to ${projectedTotal} hrs, exceeding the ${teacherCap} hrs cap without a Special Exception reason.`,
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const updatePayload: Record<string, unknown> = {
      hours: nextHours,
      date: nextDate,
      updated_at: new Date().toISOString(),
    };

    if (typeof body.course_code === 'string' && body.course_code.trim()) {
      updatePayload.course_code = body.course_code.trim().toUpperCase();
    }
    if (typeof body.session_type === 'string' && body.session_type.trim()) {
      updatePayload.session_type = body.session_type.trim();
    }
    if (body.notes !== undefined) {
      updatePayload.notes = typeof body.notes === 'string' ? body.notes.trim() : '';
    }
    if (typeof body.department_id === 'string' && body.department_id.trim()) {
      updatePayload.department_id = body.department_id.trim();
    }
    if (typeof body.department === 'string') {
      updatePayload.department = body.department;
    }
    if (body.is_special_condition !== undefined || body.special_condition_reason !== undefined) {
      updatePayload.is_special_condition = nextIsSpecial;
      updatePayload.special_condition_reason = nextIsSpecial ? nextSpecialReason || null : null;
    }

    // Atomic conditional update (never alters payroll_cycle or finalized/approved/expired rows)
    const { data: updatedRow, error: updateErr } = await admin
      .from('timesheets')
      .update(updatePayload)
      .eq('id', id)
      .not('status', 'in', '("PAID","APPROVED","EXPIRED")')
      .select(TIMESHEET_SELECT)
      .maybeSingle();

    if (updateErr) {
      return NextResponse.json(
        { success: false, error: updateErr.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (!updatedRow) {
      return NextResponse.json(
        {
          success: false,
          error: 'Request could not be updated because its status is PAID, APPROVED, or EXPIRED.',
        },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    try {
      const teacherName = existingTeacher?.name || 'Faculty Member';
      const course = updatedRow.course_code || existingRow.course_code || 'GEN';
      await logAuditEvent({
        action_type: 'REQUEST_UPDATED',
        category: 'WORKFLOW',
        entity_type: 'timesheet',
        entity_id: id,
        actor_id: session.user.id,
        actor_name: session.user.name,
        actor_email: session.user.email,
        actor_role: session.user.roles.join(' + ') || session.user.role,
        target_label: `${teacherName} (${course} • ${nextHours.toFixed(1)} hrs)`,
        summary: `Updated request for ${teacherName} (${course} • ${nextHours.toFixed(1)} hrs on ${nextDate})`,
        old_values: {
          hours: existingRow.hours,
          date: existingRow.date,
          course_code: existingRow.course_code,
          session_type: existingRow.session_type,
          department_id: existingRow.department_id,
          status: existingRow.status,
        },
        new_values: {
          hours: updatedRow.hours,
          date: updatedRow.date,
          course_code: updatedRow.course_code,
          session_type: updatedRow.session_type,
          department_id: updatedRow.department_id,
          status: updatedRow.status,
        },
      });
    } catch (auditErr) {
      console.warn('[API /api/requests PUT] Audit log notice:', auditErr);
    }

    return NextResponse.json(
      { success: true, data: updatedRow },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/requests PUT] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

/**
 * DELETE /api/requests
 * Withdraws/deletes a pending/rejected claim while enforcing HoD scope, cycle lock, and PAID/APPROVED/EXPIRED immutability.
 */
export async function DELETE(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    const isSuperAdmin = session.user.roles.includes('SUPER_ADMIN');
    const isHod = session.user.roles.includes('HOD');

    if (!isHod && !isSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only Heads of Department (HOD) or Super Administrators can withdraw extra hours requests.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const { searchParams } = new URL(req.url);
    let id = searchParams.get('id')?.trim() || '';
    if (!id) {
      try {
        const body = await req.json();
        if (body && typeof body === 'object' && typeof body.id === 'string') {
          id = body.id.trim();
        }
      } catch {
        // Optional body
      }
    }

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Missing request ID to delete.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const { data: existingRow, error: fetchErr } = await admin
      .from('timesheets')
      .select(
        'id, teacher_id, date, hours, status, course_code, department_id, teacher:users!timesheets_teacher_id_fkey(id, name, department_id)'
      )
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existingRow) {
      return NextResponse.json(
        { success: false, error: 'Timesheet request not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const existingTeacher = (Array.isArray(existingRow.teacher)
      ? existingRow.teacher[0]
      : existingRow.teacher) as { id: string; name?: string | null; department_id?: string | null } | null;

    const existingDeptId = existingRow.department_id || existingTeacher?.department_id || null;

    if (!isSuperAdmin) {
      if (!existingDeptId || !session.user.managed_department_ids.includes(existingDeptId)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: You do not manage the department for this request.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    const existingStatus = String(existingRow.status || '').toUpperCase();
    if (IMMUTABLE_CLAIM_STATUSES.has(existingStatus)) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot delete a ${existingStatus} request. Finalized, approved, or expired requests cannot be withdrawn.`,
        },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    const serverCycle = await resolveServerActivePayrollCycle(admin);
    if (serverCycle.settings.is_locked && !isSuperAdmin) {
      return NextResponse.json(
        {
          success: false,
          error: `Deletion blocked: The active payroll cycle (${serverCycle.activeCycle.label}) is currently locked by Finance.`,
        },
        { status: 423, headers: NO_CACHE_HEADERS }
      );
    }

    const { data: deletedRow, error: deleteErr } = await admin
      .from('timesheets')
      .delete()
      .eq('id', id)
      .not('status', 'in', '("PAID","APPROVED","EXPIRED")')
      .select('id, teacher_id, date, hours, status, course_code, department_id')
      .maybeSingle();

    if (deleteErr) {
      return NextResponse.json(
        { success: false, error: deleteErr.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (!deletedRow) {
      return NextResponse.json(
        {
          success: false,
          error: 'Request could not be deleted because its status is PAID, APPROVED, or EXPIRED.',
        },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    try {
      const teacherName = existingTeacher?.name || 'Faculty Member';
      const course = existingRow.course_code || 'GEN';
      const hrs = Number(existingRow.hours) || 0;
      await logAuditEvent({
        action_type: 'REQUEST_DELETED',
        category: 'WORKFLOW',
        entity_type: 'timesheet',
        entity_id: id,
        actor_id: session.user.id,
        actor_name: session.user.name,
        actor_email: session.user.email,
        actor_role: session.user.roles.join(' + ') || session.user.role,
        target_label: `${teacherName} (${course} • ${hrs.toFixed(1)} hrs)`,
        summary: `Withdrew request for ${teacherName} (${course} • ${hrs.toFixed(1)} hrs on ${existingRow.date})`,
        old_values: {
          status: existingRow.status,
          hours: existingRow.hours,
          date: existingRow.date,
          course_code: existingRow.course_code,
          department_id: existingRow.department_id,
        },
        new_values: {},
      });
    } catch (auditErr) {
      console.warn('[API /api/requests DELETE] Audit log notice:', auditErr);
    }

    return NextResponse.json(
      { success: true, data: deletedRow },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/requests DELETE] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

/**
 * PATCH /api/requests
 * Atomic, idempotent, RBAC-enforced workflow state transitions:
 * - DEAN_APPROVE / DEAN_REJECT (Dean of faculty, Acting-Dean Coordinator, or SUPER_ADMIN)
 * - APPROVED / REJECTED (COORDINATOR or SUPER_ADMIN)
 * - RESUBMIT (HOD or SUPER_ADMIN, single ID only)
 * - PAID (ACCOUNTANT, SUPER_ADMIN, or explicit can_view_finance)
 */
export async function PATCH(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request body: expected a JSON object.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const body = rawBody as Record<string, unknown>;
    const admin = createAdminClient();

    // Server-verified actor identity & roles
    const reviewerId = session.user.id;
    const reviewerRoles = session.user.roles;
    const reviewerName = session.user.name;
    const reviewerEmail = session.user.email;
    const isSuperAdmin = reviewerRoles.includes('SUPER_ADMIN');
    const actorRoleLabel = reviewerRoles.join(' + ') || session.user.role;

    const action = typeof body.action === 'string' ? body.action.trim().toUpperCase() : '';
    let newStatus =
      typeof body.status === 'string'
        ? body.status.trim().toUpperCase()
        : action === 'RESUBMIT'
        ? 'PENDING'
        : '';

    if (action === 'DEAN_APPROVE') {
      newStatus = 'PENDING_COORDINATOR';
    } else if (action === 'DEAN_REJECT') {
      newStatus = 'REJECTED';
    }

    const isDeanAction = action === 'DEAN_APPROVE' || action === 'DEAN_REJECT';
    const isResubmit = action === 'RESUBMIT' || (newStatus === 'PENDING' && !isDeanAction);

    if (
      !['APPROVED', 'REJECTED', 'PAID', 'PENDING', 'PENDING_DEAN', 'PENDING_COORDINATOR'].includes(
        newStatus
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Invalid status: Must be 'APPROVED', 'REJECTED', 'PAID', 'PENDING', 'PENDING_DEAN', or 'PENDING_COORDINATOR'.",
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const rawIds: unknown[] = Array.isArray(body.ids)
      ? body.ids
      : typeof body.id === 'string'
      ? [body.id]
      : [];
    const targetIds = Array.from(
      new Set(
        rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((s) => s.trim())
      )
    );

    if (targetIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Missing target request ID(s) to update.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (isResubmit && targetIds.length !== 1) {
      return NextResponse.json(
        {
          success: false,
          error: 'Resubmission supports exactly one target request at a time.',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Fetch target records
    const { data: targetRowsRaw, error: fetchTargetError } = await admin
      .from('timesheets')
      .select(
        'id, date, status, hours, course_code, session_type, notes, teacher_id, submitted_by_id, department_id, billing_cycle_id, payroll_cycle, expiration_reason, expired_at, locked_rate_iqd, locked_exchange_rate, rejected_by_role, rejection_reason, previous_coordinator_rejection_reason, previous_coordinator_rejected_at, was_rejected_by_coordinator, is_special_condition, special_condition_reason, billing_cycle:billing_cycles(id, cycle_name, status, start_date, end_date), teacher:users!timesheets_teacher_id_fkey(id, name, email, role, academic_title, hourly_rate, department_id, department_ids, max_weekly_hours)'
      )
      .in('id', targetIds);

    if (fetchTargetError || !targetRowsRaw || targetRowsRaw.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Target timesheet request(s) not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    if (targetRowsRaw.length !== targetIds.length) {
      return NextResponse.json(
        { success: false, error: 'One or more target timesheet request(s) were not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const targetRows = targetRowsRaw as Array<Record<string, any>>;

    // 1. RBAC & Scope Authorization (always checked BEFORE state machine / immutability so unauthorized callers get 403)
    if (isDeanAction) {
      if (!isSuperAdmin) {
        if (!hasEffectivePermission(session, 'can_review_dean_requests')) {
          return NextResponse.json(
            {
              success: false,
              error:
                'Forbidden: You do not have permission to review or endorse Dean requests (can_review_dean_requests).',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }

        // Anti-self-endorsement check
        if (targetRows.some((r) => r.teacher_id === reviewerId)) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: You cannot endorse or reject your own extra hours request.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }

        const rowDeptIds = targetRows.map((r) => {
          const teacherObj = Array.isArray(r.teacher) ? r.teacher[0] : r.teacher;
          return r.department_id || teacherObj?.department_id || null;
        });

        // Fail closed if any claim is missing a department_id
        if (rowDeptIds.some((d) => !d)) {
          return NextResponse.json(
            {
              success: false,
              error:
                'Forbidden: Cannot verify Dean faculty jurisdiction because one or more claims lack a department assignment.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }

        const uniqueDeptIds = Array.from(new Set(rowDeptIds as string[]));
        const { data: depts } = await admin
          .from('departments')
          .select('id, faculty_id')
          .in('id', uniqueDeptIds);

        const deptToFaculty = new Map<string, string>();
        for (const d of depts || []) {
          if (d.id && d.faculty_id) {
            deptToFaculty.set(String(d.id), String(d.faculty_id));
          }
        }

        // Fail closed if any target department lacks a faculty_id
        if (uniqueDeptIds.some((dId) => !deptToFaculty.has(dId))) {
          return NextResponse.json(
            {
              success: false,
              error:
                'Forbidden: Cannot verify Dean faculty jurisdiction for one or more target departments.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }

        const facultyIds = Array.from(new Set(uniqueDeptIds.map((dId) => deptToFaculty.get(dId)!)));
        const deanAuth = await authorizeDeanFacultyAccess(admin, session, facultyIds);
        if (!deanAuth.ok) {
          return NextResponse.json(
            { success: false, error: deanAuth.error },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
      }
    } else if (isResubmit) {
      if (!reviewerRoles.includes('HOD') && !isSuperAdmin) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Only Heads of Department (HOD) or Super Administrators can revise and resubmit claims.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      if (!isSuperAdmin) {
        const existingRow = targetRows[0];
        const existingTeacherObj = Array.isArray(existingRow.teacher)
          ? existingRow.teacher[0]
          : existingRow.teacher;
        const existingDeptId =
          existingRow.department_id || existingTeacherObj?.department_id || null;

        if (!existingDeptId || !session.user.managed_department_ids.includes(existingDeptId)) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: You do not manage the department for this claim.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }

        if (body.department_id !== undefined) {
          const targetDeptId =
            typeof body.department_id === 'string' ? body.department_id.trim() : '';
          if (!targetDeptId || !session.user.managed_department_ids.includes(targetDeptId)) {
            return NextResponse.json(
              {
                success: false,
                error: 'Forbidden: Target department is outside your managed department scope.',
              },
              { status: 403, headers: NO_CACHE_HEADERS }
            );
          }
          if (!teacherBelongsToDepartment(existingTeacherObj, targetDeptId)) {
            return NextResponse.json(
              {
                success: false,
                error: 'Forbidden: Target faculty member does not belong to the selected department.',
              },
              { status: 403, headers: NO_CACHE_HEADERS }
            );
          }
        }
      }
    } else if (newStatus === 'PAID') {
      const canMarkPaid = hasEffectivePermission(session, 'can_view_finance');

      if (!canMarkPaid) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Only Finance / Accountant, Super Admin, or users explicitly granted Finance authority (can_view_finance) can mark requests as PAID.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    } else {
      // Stage 2: APPROVED or REJECTED
      if (!reviewerRoles.includes('COORDINATOR') && !isSuperAdmin) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Only the Academic Coordinator (or Super Admin) has authority to approve or reject requests.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    // 2. PAID Immutability & State Machine / Idempotency Pre-Validation
    const isDisbursalOnly = newStatus === 'PAID';
    const hasAlreadyPaid = targetRows.some(
      (r) => String(r.status || '').toUpperCase() === 'PAID'
    );

    if (hasAlreadyPaid && !isDisbursalOnly) {
      return NextResponse.json(
        {
          success: false,
          error:
            'This request has already been finalized and Paid in Finance. Archived payroll records cannot be modified.',
        },
        { status: 409, headers: NO_CACHE_HEADERS }
      );
    }

    let allowedSourceStatuses: string[] = [];

    if (action === 'DEAN_APPROVE') {
      if (targetRows.every((r) => String(r.status || '').toUpperCase() === 'PENDING_COORDINATOR')) {
        return NextResponse.json(
          {
            success: true,
            idempotent: true,
            count: 0,
            status: 'PENDING_COORDINATOR',
            data: [],
          },
          { headers: NO_CACHE_HEADERS }
        );
      }
      allowedSourceStatuses = ['PENDING_DEAN', 'PENDING'];
      if (targetRows.some((r) => !allowedSourceStatuses.includes(String(r.status || '').toUpperCase()))) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Invalid state transition: Only PENDING_DEAN or PENDING claims can be endorsed by the Dean.',
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (action === 'DEAN_REJECT') {
      if (
        targetRows.every(
          (r) =>
            String(r.status || '').toUpperCase() === 'REJECTED' &&
            String(r.rejected_by_role || '').toUpperCase() === 'DEAN'
        )
      ) {
        return NextResponse.json(
          {
            success: true,
            idempotent: true,
            count: 0,
            status: 'REJECTED',
            data: [],
          },
          { headers: NO_CACHE_HEADERS }
        );
      }
      allowedSourceStatuses = ['PENDING_DEAN', 'PENDING'];
      if (targetRows.some((r) => !allowedSourceStatuses.includes(String(r.status || '').toUpperCase()))) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Invalid state transition: Only PENDING_DEAN or PENDING claims can be rejected by the Dean.',
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (isResubmit) {
      allowedSourceStatuses = ['REJECTED', 'REJECTED_BY_DEAN'];
      const currentStatus = String(targetRows[0].status || '').toUpperCase();
      if (!allowedSourceStatuses.includes(currentStatus)) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot resubmit request from status '${currentStatus}'. Only rejected claims can be resubmitted.`,
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (newStatus === 'PAID') {
      if (targetRows.every((r) => String(r.status || '').toUpperCase() === 'PAID')) {
        return NextResponse.json(
          {
            success: true,
            idempotent: true,
            count: 0,
            status: 'PAID',
            data: [],
          },
          { headers: NO_CACHE_HEADERS }
        );
      }
      allowedSourceStatuses = ['APPROVED'];
      if (targetRows.some((r) => String(r.status || '').toUpperCase() !== 'APPROVED')) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Cannot mark unapproved claim as PAID. Claims must be APPROVED by the Academic Coordinator before Finance disbursal.',
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (newStatus === 'APPROVED') {
      if (targetRows.every((r) => String(r.status || '').toUpperCase() === 'APPROVED')) {
        return NextResponse.json(
          {
            success: true,
            idempotent: true,
            count: 0,
            status: 'APPROVED',
            data: [],
          },
          { headers: NO_CACHE_HEADERS }
        );
      }
      if (!isSuperAdmin && targetRows.some((r) => String(r.status || '').toUpperCase() === 'PENDING_DEAN')) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Approval blocked: This claim is currently awaiting Faculty Dean endorsement (Stage 1). It must be endorsed by the Dean before final Coordinator approval.',
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      allowedSourceStatuses = isSuperAdmin
        ? ['PENDING_COORDINATOR', 'PENDING', 'PENDING_DEAN']
        : ['PENDING_COORDINATOR', 'PENDING'];
      if (targetRows.some((r) => !allowedSourceStatuses.includes(String(r.status || '').toUpperCase()))) {
        return NextResponse.json(
          {
            success: false,
            error: 'Invalid state transition: Request cannot be approved from its current status.',
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (newStatus === 'REJECTED') {
      if (targetRows.every((r) => String(r.status || '').toUpperCase() === 'REJECTED')) {
        return NextResponse.json(
          {
            success: true,
            idempotent: true,
            count: 0,
            status: 'REJECTED',
            data: [],
          },
          { headers: NO_CACHE_HEADERS }
        );
      }
      allowedSourceStatuses = ['PENDING_COORDINATOR', 'PENDING', 'PENDING_DEAN'];
      if (targetRows.some((r) => !allowedSourceStatuses.includes(String(r.status || '').toUpperCase()))) {
        return NextResponse.json(
          {
            success: false,
            error: 'Invalid state transition: Request cannot be rejected from its current status.',
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }
    } else {
      // Explicit PENDING_DEAN / PENDING_COORDINATOR direct set (if ever invoked)
      if (!isSuperAdmin) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Invalid direct status mutation.' },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
      allowedSourceStatuses = ['PENDING', 'PENDING_DEAN', 'PENDING_COORDINATOR', 'REJECTED'];
    }

    // 3. Resolve authoritative server-side active payroll cycle & enforce active-cycle lock
    const serverCycle = await resolveServerActivePayrollCycle(admin);
    if (!isSuperAdmin && !isDisbursalOnly && serverCycle.settings.is_locked) {
      return NextResponse.json(
        {
          success: false,
          error: `Action blocked: The active payroll cycle (${serverCycle.activeCycle.label}) is currently locked by Finance while disbursals are finalized.`,
        },
        { status: 423, headers: NO_CACHE_HEADERS }
      );
    }

    const rejectionReason =
      typeof body.reason === 'string'
        ? body.reason.trim()
        : typeof body.rejection_reason === 'string'
        ? body.rejection_reason.trim()
        : '';
    const nowIso = new Date().toISOString();

    const previousStatusById = new Map<string, string>();
    for (const r of targetRows) {
      previousStatusById.set(String(r.id), String(r.status || ''));
    }

    // 4. Resolve active exchange rate and academic rates for canonical rate locking
    let dbRates: CanonicalRateTier[] = [];
    let rawExchangeRate: number | null = null;
    let iqdPerUsd = 1520;
    if (newStatus === 'APPROVED' || newStatus === 'PAID') {
      const [ratesRes, sysRes] = await Promise.all([
        admin.from('academic_rates').select('title, hourly_rate_iqd, hourly_rate, is_active'),
        admin.from('system_settings').select('exchange_rate').limit(1).maybeSingle(),
      ]);
      dbRates = (ratesRes.data || []) as CanonicalRateTier[];
      rawExchangeRate =
        sysRes.data?.exchange_rate != null ? Number(sysRes.data.exchange_rate) : 152000;
      iqdPerUsd = getIqdPerUsd(rawExchangeRate);
    }

    // 5. Execute atomic conditional update
    let updatedRows: Array<Record<string, any>> = [];
    let resubmitStatusOutcome = 'PENDING';
    let resubmitRoutingNote: string | null = null;

    if (isResubmit) {
      const targetId = targetIds[0];
      const existingRow = targetRows[0];

      const rawResubmitDate =
        body.date !== undefined
          ? typeof body.date === 'string'
            ? body.date
            : null
          : existingRow.date;
      const resubmitDate = normalizeToBaghdadDateOnly(rawResubmitDate);

      if (!resubmitDate) {
        return NextResponse.json(
          { success: false, error: 'Invalid teaching date format. Expected YYYY-MM-DD.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const resubmitBounds = getPreviousAndActiveSubmissionBounds(undefined, {
        startDate: serverCycle.activeCycle.startDate,
        endDate: serverCycle.activeCycle.endDate,
        label: serverCycle.activeCycle.label,
      });

      if (resubmitDate > resubmitBounds.maxDate || resubmitDate < resubmitBounds.minDate) {
        return NextResponse.json(
          {
            success: false,
            error: `Resubmission date (${resubmitDate}) must be between ${resubmitBounds.minDate} and ${resubmitBounds.maxDate}.`,
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      if (isUniversityWeekend(resubmitDate)) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).',
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const resubmitHours =
        body.hours !== undefined
          ? body.hours === null || body.hours === '' || typeof body.hours === 'boolean'
            ? NaN
            : Number(body.hours)
          : Number(existingRow.hours);

      if (!Number.isFinite(resubmitHours) || resubmitHours <= 0) {
        return NextResponse.json(
          { success: false, error: 'Invalid extra hours quantity: Hours must be greater than 0.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      // Weekly 8.0h/wk cap validation (excluding existingRow.id)
      const existingTeacherObj: any = Array.isArray(existingRow.teacher)
        ? existingRow.teacher[0]
        : existingRow.teacher;
      const teacherCap =
        existingTeacherObj?.max_weekly_hours != null
          ? Number(existingTeacherObj.max_weekly_hours)
          : 8.0;
      const weekRange = getUniversityWeekBounds(resubmitDate);

      const { data: weekRecords } = await admin
        .from('timesheets')
        .select('hours')
        .eq('teacher_id', existingRow.teacher_id)
        .neq('id', existingRow.id)
        .gte('date', weekRange.startDate)
        .lte('date', weekRange.endDate)
        .not('status', 'in', EXCLUDED_WEEKLY_CAP_STATUSES);

      const existingWeeklySum = (weekRecords || []).reduce(
        (sum, item) => sum + Number(item.hours || 0),
        0
      );
      const projectedTotal = existingWeeklySum + resubmitHours;
      const nextIsSpecial =
        body.is_special_condition !== undefined
          ? Boolean(body.is_special_condition)
          : Boolean(existingRow.is_special_condition);
      const nextSpecialReason =
        body.special_condition_reason !== undefined
          ? typeof body.special_condition_reason === 'string'
            ? body.special_condition_reason.trim()
            : ''
          : typeof existingRow.special_condition_reason === 'string'
          ? existingRow.special_condition_reason.trim()
          : '';

      if (projectedTotal > teacherCap && (!nextIsSpecial || !nextSpecialReason)) {
        return NextResponse.json(
          {
            success: false,
            error: `Weekly extra hours limit exceeded: Teacher already has ${existingWeeklySum} hrs in ${weekRange.label}. Resubmitting ${resubmitHours} hrs brings the weekly total to ${projectedTotal} hrs, exceeding the ${teacherCap} hrs cap without a Special Exception reason.`,
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const resubmitCourse = (
        typeof body.course_code === 'string' && body.course_code.trim()
          ? body.course_code
          : existingRow.course_code || 'GEN'
      )
        .trim()
        .toUpperCase();
      const resubmitSessionType =
        typeof body.session_type === 'string' && body.session_type.trim()
          ? body.session_type.trim()
          : existingRow.session_type || 'Instructional Extra Session';

      let resubmitNotes =
        typeof body.notes === 'string' ? body.notes : existingRow.notes || '';
      resubmitNotes = cleanRejectionNotes(resubmitNotes);

      const resubmitDeptId =
        (typeof body.department_id === 'string' && body.department_id.trim()) ||
        existingRow.department_id ||
        existingTeacherObj?.department_id ||
        null;

      // Preserve existingRow.submitted_by_id when SUPER_ADMIN resubmits
      const resubmitSubmitterId = isSuperAdmin
        ? existingRow.submitted_by_id || reviewerId
        : reviewerId;

      const resubmitRouting = await resolveSmartApprovalRouting({
        departmentId: resubmitDeptId,
        submittedById: resubmitSubmitterId,
        teacherId: existingRow.teacher_id,
        client: admin,
      });
      resubmitStatusOutcome = resubmitRouting.status;
      resubmitRoutingNote = resubmitRouting.deanEndorsementNote;

      const isCoordRejection =
        existingRow.rejected_by_role === 'COORDINATOR' ||
        Boolean(existingRow.previous_coordinator_rejection_reason) ||
        (Boolean(existingRow.rejection_reason) && existingRow.rejected_by_role !== 'DEAN');

      const resubmitPayload: Record<string, unknown> = {
        status: resubmitRouting.status,
        approved_at: null,
        payroll_cycle: serverCycle.activeCycleKey,
        billing_cycle_id: serverCycle.activeCycleRow?.id || existingRow.billing_cycle_id || null,
        expiration_reason: null,
        expired_at: null,
        dean_approved_by: resubmitRouting.deanApprovedBy,
        dean_approved_at: resubmitRouting.deanApprovedAt,
        dean_endorsement_note: resubmitRouting.deanEndorsementNote,
        rejection_reason: null,
        rejected_by_role: null,
        updated_at: nowIso,
        date: resubmitDate,
        hours: resubmitHours,
        course_code: resubmitCourse,
        session_type: resubmitSessionType,
        notes: resubmitNotes,
      };

      if (isCoordRejection) {
        resubmitPayload.was_rejected_by_coordinator = true;
        resubmitPayload.previous_coordinator_rejection_reason =
          existingRow.rejection_reason || existingRow.previous_coordinator_rejection_reason;
        resubmitPayload.previous_coordinator_rejected_at =
          existingRow.previous_coordinator_rejected_at || nowIso;
      }

      if (typeof body.department === 'string') resubmitPayload.department = body.department;
      if (typeof body.department_id === 'string' && body.department_id.trim()) {
        resubmitPayload.department_id = body.department_id.trim();
      }
      if (body.is_special_condition !== undefined || body.special_condition_reason !== undefined) {
        resubmitPayload.is_special_condition = nextIsSpecial;
        resubmitPayload.special_condition_reason = nextIsSpecial ? nextSpecialReason || null : null;
      }

      const { data: resubmitted, error: resubmitError } = await admin
        .from('timesheets')
        .update(resubmitPayload)
        .eq('id', targetId)
        .in('status', allowedSourceStatuses)
        .select(TIMESHEET_SELECT);

      if (resubmitError) {
        console.error('[API /api/requests PATCH resubmit] Error:', resubmitError);
        return NextResponse.json(
          { success: false, error: resubmitError.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      if (!resubmitted || resubmitted.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error: 'Request state changed concurrently and could not be resubmitted.',
          },
          { status: 409, headers: NO_CACHE_HEADERS }
        );
      }

      updatedRows = resubmitted;
    } else {
      const updatePayload: Record<string, unknown> = {
        status: newStatus,
        updated_at: nowIso,
      };

      if (action === 'DEAN_APPROVE') {
        updatePayload.dean_approved_by = reviewerId;
        updatePayload.dean_approved_at = nowIso;
        updatePayload.dean_endorsement_note = 'Endorsed by Faculty Dean';
        updatePayload.rejection_reason = null;
      } else if (action === 'DEAN_REJECT') {
        updatePayload.rejected_by_role = 'DEAN';
        updatePayload.rejection_reason = rejectionReason || 'Rejected by Dean';
      } else if (newStatus === 'APPROVED') {
        updatePayload.approved_at = nowIso;
        updatePayload.rejection_reason = null;
        updatePayload.payroll_cycle = serverCycle.activeCycleKey;
        if (serverCycle.activeCycleRow?.id) {
          updatePayload.billing_cycle_id = serverCycle.activeCycleRow.id;
        }
      } else if (newStatus === 'REJECTED') {
        updatePayload.rejected_by_role = 'COORDINATOR';
        updatePayload.rejection_reason = rejectionReason || null;
        updatePayload.previous_coordinator_rejection_reason = rejectionReason || null;
        updatePayload.previous_coordinator_rejected_at = nowIso;
      }

      // Before transitioning APPROVED -> PAID, backfill missing payroll_cycle or locked_rate_iqd
      // while the row is still APPROVED (so the Postgres PAID immutability trigger allows it).
      if (newStatus === 'PAID') {
        for (const r of targetRows) {
          const preUpdate: Record<string, unknown> = {};
          if (!r.payroll_cycle) {
            preUpdate.payroll_cycle = getPayrollCycleKeyForDate(r.date) || serverCycle.activeCycleKey;
          }
          if (!r.locked_rate_iqd || Number(r.locked_rate_iqd) <= 0) {
            const teacherObj = Array.isArray(r.teacher) ? r.teacher[0] : r.teacher;
            preUpdate.locked_rate_iqd = resolveCanonicalHourlyRateIqd(
              teacherObj,
              dbRates,
              rawExchangeRate,
              r.locked_rate_iqd
            );
            preUpdate.locked_exchange_rate = iqdPerUsd;
          }
          if (Object.keys(preUpdate).length > 0) {
            await admin
              .from('timesheets')
              .update(preUpdate)
              .eq('id', r.id)
              .eq('status', 'APPROVED');
          }
        }
      }

      // Atomic conditional transition: only rows still in allowedSourceStatuses are updated
      const { data: updated, error: updateError } = await admin
        .from('timesheets')
        .update(updatePayload)
        .in('id', targetIds)
        .in('status', allowedSourceStatuses)
        .select(TIMESHEET_SELECT);

      if (updateError) {
        console.error('[API /api/requests PATCH] Update error:', updateError);
        return NextResponse.json(
          { success: false, error: updateError.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      updatedRows = updated || [];

      if (updatedRows.length === 0) {
        return NextResponse.json(
          {
            success: true,
            idempotent: true,
            count: 0,
            status: newStatus,
            data: [],
          },
          { headers: NO_CACHE_HEADERS }
        );
      }

      // Canonical Rate Locking on Coordinator APPROVED transition
      if (newStatus === 'APPROVED') {
        for (const row of updatedRows) {
          if (!row.locked_rate_iqd || Number(row.locked_rate_iqd) <= 0) {
            const teacherObj = Array.isArray(row.teacher) ? row.teacher[0] : row.teacher;
            const resolvedRateIQD = resolveCanonicalHourlyRateIqd(
              teacherObj,
              dbRates,
              rawExchangeRate,
              row.locked_rate_iqd
            );

            await admin
              .from('timesheets')
              .update({
                locked_rate_iqd: resolvedRateIQD,
                locked_exchange_rate: iqdPerUsd,
              })
              .eq('id', row.id)
              .eq('status', 'APPROVED');

            row.locked_rate_iqd = resolvedRateIQD;
            row.locked_exchange_rate = iqdPerUsd;
          }
        }
      }

      // Clean notes of legacy bracketed rejection tags when rejected
      if (newStatus === 'REJECTED') {
        for (const row of updatedRows) {
          const cleanNotes = cleanRejectionNotes(row.notes || '');
          if (cleanNotes !== (row.notes || '')) {
            await admin
              .from('timesheets')
              .update({ notes: cleanNotes })
              .eq('id', row.id)
              .eq('status', 'REJECTED');
            row.notes = cleanNotes;
          }
        }
      }
    }

    // 6. Record audit entries ONLY for rows actually returned by atomic .select()
    try {
      for (const row of updatedRows) {
        const defaultPrev = newStatus === 'PAID' ? 'APPROVED' : 'PENDING';
        const rawPrev = previousStatusById.get(String(row.id));
        const prevStatus =
          rawPrev && rawPrev.trim().length > 0 ? rawPrev.trim().toUpperCase() : defaultPrev;
        const nextStatus = isResubmit ? resubmitStatusOutcome : newStatus;
        const teacherObj = Array.isArray(row.teacher) ? row.teacher[0] : row.teacher;
        const teacherName = teacherObj?.name || 'Faculty Member';
        const courseCode = row.course_code || row.subject || row.course_name || 'GEN';
        const hoursNum = Number(row.hours) || 0;
        const targetLabel = `${teacherName} (${courseCode} • ${hoursNum.toFixed(1)} hrs)`;
        const effectiveCycleKey =
          (typeof row.payroll_cycle === 'string' && row.payroll_cycle.trim()) ||
          serverCycle.activeCycleKey;

        let summary = '';
        let actionType = 'STATUS_UPDATED';
        const oldValues: Record<string, unknown> = {
          status: prevStatus,
          course: courseCode,
          hours: hoursNum,
        };
        const newValues: Record<string, unknown> = {
          status: nextStatus,
          course: courseCode,
          hours: hoursNum,
        };
        const detailsPayload: Record<string, unknown> = {
          previous_status: prevStatus,
          new_status: nextStatus,
          course_code: courseCode,
          hours: hoursNum,
          batch_count: updatedRows.length,
        };

        if (isResubmit) {
          summary = `Request Resubmitted: ${prevStatus} → ${resubmitStatusOutcome === 'PENDING_DEAN' ? 'Pending Dean Review' : 'Pending Coordinator Review'} (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)${resubmitRoutingNote ? ` — ${resubmitRoutingNote}` : ''}`;
          actionType = 'REQUEST_RESUBMITTED';
          if (resubmitRoutingNote) {
            newValues.dean_endorsement_note = resubmitRoutingNote;
            detailsPayload.dean_endorsement_note = resubmitRoutingNote;
          }
        } else if (action === 'DEAN_APPROVE') {
          summary = `Dean Endorsement: ${prevStatus} → Pending Coordinator (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)`;
          actionType = 'DEAN_APPROVED';
          newValues.dean_endorsement_note = 'Endorsed by Faculty Dean';
          detailsPayload.dean_endorsement_note = 'Endorsed by Faculty Dean';
        } else if (action === 'DEAN_REJECT') {
          summary = `Dean Rejection: ${prevStatus} → Rejected (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)${rejectionReason ? ` - Reason: ${rejectionReason}` : ''}`;
          actionType = 'DEAN_REJECTED';
          if (rejectionReason) {
            newValues.rejection_reason = rejectionReason;
            detailsPayload.rejection_reason = rejectionReason;
          }
        } else if (newStatus === 'APPROVED') {
          summary = `Coordinator Final Approval: ${prevStatus} → Approved (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)`;
          actionType = updatedRows.length > 1 ? 'BATCH_APPROVE_REQUEST' : 'STATUS_APPROVED';
          if (effectiveCycleKey) {
            oldValues.payroll_cycle = effectiveCycleKey;
            newValues.payroll_cycle = effectiveCycleKey;
          }
        } else if (newStatus === 'REJECTED') {
          summary = `Coordinator Rejection: ${prevStatus} → Rejected (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)${rejectionReason ? ` - Reason: ${rejectionReason}` : ''}`;
          actionType = 'STATUS_REJECTED';
          if (rejectionReason) {
            newValues.rejection_reason = rejectionReason;
            detailsPayload.rejection_reason = rejectionReason;
          }
        } else {
          // PAYROLL DISBURSED: capture exact pre-disbursal status (APPROVED) + consistent context fields
          const lockedRate =
            row.locked_rate_iqd != null && Number(row.locked_rate_iqd) > 0
              ? Number(row.locked_rate_iqd)
              : null;
          const effectiveRateIqd = resolveCanonicalHourlyRateIqd(
            teacherObj,
            dbRates,
            rawExchangeRate,
            lockedRate
          );
          const totalPayoutIqd = Math.round(hoursNum * effectiveRateIqd);

          oldValues.payroll_cycle = effectiveCycleKey;
          newValues.payroll_cycle = effectiveCycleKey;
          oldValues.total_payout = totalPayoutIqd;
          newValues.total_payout = totalPayoutIqd;

          summary = `Status: Approved → Paid (${hoursNum.toFixed(1)} hrs • ${totalPayoutIqd.toLocaleString('en-US')} IQD)`;
          actionType = 'MARK_PAID_DISBURSAL';
        }

        await logAuditEvent({
          action_type: actionType,
          category: newStatus === 'PAID' ? 'WORKFLOW' : 'WORKFLOW',
          entity_type: 'timesheet',
          entity_id: row.id,
          actor_id: reviewerId,
          actor_name: reviewerName,
          actor_email: reviewerEmail,
          actor_role: actorRoleLabel,
          target_label: targetLabel,
          summary,
          old_values: oldValues,
          new_values: newValues,
          details: detailsPayload,
        });
      }
    } catch (auditErr) {
      console.warn('[API /api/requests PATCH] Audit log error:', auditErr);
    }

    return NextResponse.json(
      {
        success: true,
        count: updatedRows.length,
        status: isResubmit ? resubmitStatusOutcome : newStatus,
        data: updatedRows,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/requests PATCH] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

/**
 * GET /api/requests
 * Retrieves extra hours requests with strict server-verified RBAC and scope isolation.
 */
export async function GET(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    const { searchParams } = new URL(req.url);
    const departmentId = searchParams.get('department_id')?.trim() || null;
    const facultyId = searchParams.get('faculty_id')?.trim() || null;
    const teacherId = searchParams.get('teacher_id')?.trim() || null;
    const submittedById = searchParams.get('submitted_by_id')?.trim() || null;
    const status = searchParams.get('status')?.trim() || null;
    const startDate = searchParams.get('start_date')?.trim() || null;
    const endDate = searchParams.get('end_date')?.trim() || null;

    const roles = session.user.roles;
    const isSuperAdmin = roles.includes('SUPER_ADMIN');
    const isCoordinator = roles.includes('COORDINATOR');
    const isItAdmin = roles.includes('IT_ADMIN');
    const isAccountant = roles.includes('ACCOUNTANT');
    const isDean = roles.includes('DEAN');
    const isHod = roles.includes('HOD');

    const forFinanceParam = searchParams.get('for_finance') === 'true';
    if (forFinanceParam && !isSuperAdmin) {
      const statusUpper = (status || '').toUpperCase();
      const hasFinanceAccess =
        statusUpper === 'PAID'
          ? hasEffectivePermission(session, 'can_view_payment_archive')
          : hasEffectivePermission(session, 'can_view_finance');
      if (!hasFinanceAccess) {
        return NextResponse.json(
          {
            success: false,
            error:
              statusUpper === 'PAID'
                ? 'Forbidden: Payment Archive access permission (can_view_payment_archive) is required.'
                : 'Forbidden: Finance & Payroll Portal access permission (can_view_finance) is required.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    const canViewAllDepartments = hasEffectivePermission(session, 'can_view_all_departments');
    const hasGlobalViewer =
      isSuperAdmin ||
      isCoordinator ||
      canViewAllDepartments;

    const restrictToApprovedPaid =
      forFinanceParam ||
      (isAccountant && !isSuperAdmin && !isCoordinator && !isItAdmin && !isDean && !isHod);

    const admin = createAdminClient();
    let query = admin
      .from('timesheets')
      .select(TIMESHEET_SELECT)
      .order('created_at', { ascending: false })
      .order('date', { ascending: false });

    // Unified Dean Queue Access Matrix when ?faculty_id=... is requested
    if (facultyId && facultyId !== 'ALL') {
      const deanAuth = await authorizeDeanFacultyAccess(admin, session, [facultyId]);
      if (!deanAuth.ok) {
        return NextResponse.json(
          { success: false, error: deanAuth.error },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      const { data: deptRows } = await admin
        .from('departments')
        .select('id')
        .eq('faculty_id', facultyId);
      const facDeptIds = (deptRows || []).map((d) => d.id).filter(Boolean);
      if (facDeptIds.length === 0) {
        return NextResponse.json({ success: true, data: [] }, { headers: NO_CACHE_HEADERS });
      }
      if (departmentId && departmentId !== 'ALL') {
        if (!facDeptIds.includes(departmentId)) {
          return NextResponse.json({ success: true, data: [] }, { headers: NO_CACHE_HEADERS });
        }
        query = query.eq('department_id', departmentId);
      } else {
        query = query.in('department_id', facDeptIds);
      }
      if (teacherId) {
        query = query.eq('teacher_id', teacherId);
      }
      if (submittedById) {
        query = query.eq('submitted_by_id', submittedById);
      }
    } else if (!hasGlobalViewer) {
      if (!isHod && !isDean) {
        // TEACHER / VICE_DEAN (no leadership/admin): strictly own records only
        if (
          (teacherId && teacherId !== session.user.id) ||
          (departmentId && departmentId !== 'ALL') ||
          (submittedById && submittedById !== session.user.id)
        ) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: You can only view your own extra hours requests.',
            },
            { status: 403, headers: NO_CACHE_HEADERS }
          );
        }
        query = query.eq('teacher_id', session.user.id);
      } else {
        // HOD and/or DEAN (without global viewer)
        const allowedDeptIds = new Set<string>();
        if (isHod) {
          for (const dId of session.user.managed_department_ids) {
            allowedDeptIds.add(dId);
          }
        }

        if (isDean && session.user.managed_faculty_id) {
          const { data: facDepts } = await admin
            .from('departments')
            .select('id')
            .eq('faculty_id', session.user.managed_faculty_id);
          const managedFacultyDeptIds = (facDepts || [])
            .map((d) => d.id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0);
          for (const dId of managedFacultyDeptIds) {
            allowedDeptIds.add(dId);
          }
        }

        if (departmentId && departmentId !== 'ALL') {
          if (!allowedDeptIds.has(departmentId)) {
            return NextResponse.json(
              {
                success: false,
                error: 'Forbidden: Requested department is outside your authorized scope.',
              },
              { status: 403, headers: NO_CACHE_HEADERS }
            );
          }
          query = query.eq('department_id', departmentId);
        } else {
          if (allowedDeptIds.size === 0) {
            if (teacherId && teacherId !== session.user.id) {
              return NextResponse.json(
                {
                  success: false,
                  error: 'Forbidden: Requested faculty member is outside your authorized scope.',
                },
                { status: 403, headers: NO_CACHE_HEADERS }
              );
            }
            return NextResponse.json({ success: true, data: [] }, { headers: NO_CACHE_HEADERS });
          }
          query = query.in('department_id', Array.from(allowedDeptIds));
        }

        if (teacherId) {
          if (teacherId !== session.user.id) {
            const { data: targetTeacher } = await admin
              .from('users')
              .select('id, department_id, department_ids')
              .eq('id', teacherId)
              .maybeSingle();

            const targetDepts = getTeacherDepartmentIds(targetTeacher);
            const inScope = targetDepts.some((dId) => allowedDeptIds.has(dId));
            if (!inScope) {
              return NextResponse.json(
                {
                  success: false,
                  error: 'Forbidden: Requested faculty member is outside your authorized scope.',
                },
                { status: 403, headers: NO_CACHE_HEADERS }
              );
            }
          }
          query = query.eq('teacher_id', teacherId);
        }

        if (submittedById) {
          query = query.eq('submitted_by_id', submittedById);
        }
      }
    } else {
      // Global viewer (SUPER_ADMIN, COORDINATOR Stage 2 queue, or can_view_all_departments)
      if (departmentId && departmentId !== 'ALL') {
        query = query.eq('department_id', departmentId);
      }
      if (teacherId) {
        query = query.eq('teacher_id', teacherId);
      }
      if (submittedById) {
        query = query.eq('submitted_by_id', submittedById);
      }
    }

    if (startDate) {
      query = query.gte('date', startDate);
    }
    if (endDate) {
      query = query.lte('date', endDate);
    }

    if (restrictToApprovedPaid) {
      if (status && ['APPROVED', 'PAID'].includes(status.toUpperCase())) {
        query = query.eq('status', status.toUpperCase());
      } else {
        query = query.in('status', ['APPROVED', 'PAID']);
      }
    } else if (status && status !== 'ALL') {
      query = query.eq('status', status);
    }

    const { data, error } = await query.limit(300);

    if (error) {
      console.error('[API /api/requests GET] Error:', error);
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const rows = (data || []) as Array<Record<string, any>>;

    if (rows.length > 0) {
      const teacherIds = Array.from(new Set(rows.map((r) => r.teacher_id).filter(Boolean)));

      let allActiveRecords: Array<Record<string, any>> = [];
      if (teacherIds.length > 0) {
        const { data: activeRecs } = await admin
          .from('timesheets')
          .select('id, teacher_id, date, hours, status')
          .in('teacher_id', teacherIds)
          .in('status', ['PENDING_COORDINATOR', 'APPROVED', 'PAID']);
        allActiveRecords = activeRecs || [];
      }

      const { data: coursesRows } = await admin
        .from('courses')
        .select('code, course_code, name, course_name, stage:stages(name, level)');

      const coursesMap = new Map<string, { code: string; title: string; stage?: string }>();
      (coursesRows || []).forEach((c: Record<string, any>) => {
        const code = (c.course_code || c.code || '').trim().toUpperCase();
        if (code) {
          coursesMap.set(code, {
            code,
            title: c.course_name || c.name || '',
            stage: (c.stage as { name?: string } | null)?.name || '',
          });
        }
      });

      const annotatedRows = rows.map((row) => {
        const teacherCap =
          row.teacher?.max_weekly_hours != null ? Number(row.teacher.max_weekly_hours) : 8.0;
        const rowHours = Number(row.hours || 0);

        const code = (row.course_code || '').trim().toUpperCase();
        const official = coursesMap.get(code);
        const stageMatch = (row.course_activity || '').match(/\((Stage\s*\d+|Postgraduate[^)]*)\)/i);
        const stageName = stageMatch ? stageMatch[1] : official?.stage || '';

        let courseTitle = official?.title;
        if (!courseTitle && row.course_activity) {
          courseTitle = row.course_activity
            .replace(/\s*[•\-]\s*Cycle\s+[^\n]+/gi, '')
            .replace(/\s*[•\-]\s*(?:Fall|Spring|Summer)\s+Semester\s+[^\n]+/gi, '')
            .replace(/\s*[•\-]\s*Active\s+Cycle[^\n]*/gi, '')
            .replace(new RegExp(`^${code}\\s*:\\s*`, 'i'), '')
            .replace(/\s*\([^)]*\)\s*$/, '')
            .trim();
        }
        if (!courseTitle || courseTitle === row.notes) {
          courseTitle = 'Instructional Course';
        }

        const courseObj = {
          code: code || 'GEN',
          title: courseTitle,
          stage: stageName,
        };

        if (!row.teacher_id || !row.date) {
          return {
            ...row,
            course: courseObj,
          };
        }

        const weekBounds = getUniversityWeekBounds(row.date);
        const relevantStatuses =
          row.status === 'PENDING_DEAN'
            ? ['PENDING_COORDINATOR', 'APPROVED', 'PAID']
            : ['APPROVED', 'PAID'];

        const priorApprovedHours = allActiveRecords
          .filter((other) => {
            if (other.id === row.id) return false;
            if (other.teacher_id !== row.teacher_id) return false;
            if (!relevantStatuses.includes(other.status)) return false;
            const otherDate = typeof other.date === 'string' ? other.date.split('T')[0] : '';
            return otherDate >= weekBounds.startDate && otherDate <= weekBounds.endDate;
          })
          .reduce((sum, other) => sum + Number(other.hours || 0), 0);

        const isPendingReview = [
          'PENDING',
          'PENDING_DEAN',
          'PENDING_COORDINATOR',
          'PENDING_HOD_APPROVAL',
        ].includes(row.status);
        const dynamicWeeklyTotal = isPendingReview
          ? Number((priorApprovedHours + rowHours).toFixed(1))
          : Number(priorApprovedHours.toFixed(1));
        const dynamicExceedsCap = isPendingReview && dynamicWeeklyTotal > teacherCap;
        const isSpecialCondition = Boolean(row.is_special_condition || dynamicExceedsCap);

        return {
          ...row,
          course: courseObj,
          prior_approved_hours: priorApprovedHours,
          dynamic_weekly_total: dynamicWeeklyTotal,
          dynamic_exceeds_cap: dynamicExceedsCap,
          is_special_condition: isSpecialCondition,
        };
      });

      return NextResponse.json(
        { success: true, data: annotatedRows },
        { headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, data: [] },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
