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
import { getEffectiveRoles, hasAnyRole } from '@/lib/utils/roles';
import { UserRole } from '@/types/database';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

/**
 * Resolves current user info from request cookies or auth headers.
 */
function resolveCaller(req: Request): {
  id: string | null;
  role: string | null;
  roles: string[];
  name: string | null;
  email: string | null;
} {
  const cookieHeader = req.headers.get('cookie') || '';

  // 1. Check for active simulation cookie
  const simMatch = cookieHeader.match(/tius_simulated_user=([^;]+)/);
  if (simMatch) {
    try {
      const decoded = simMatch[1].includes('%') ? decodeURIComponent(simMatch[1]) : simMatch[1];
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        const parsedRoles = Array.isArray(parsed.roles)
          ? parsed.roles
          : parsed.role
            ? [parsed.role]
            : [];
        return {
          id: parsed.id || null,
          role: parsed.role || null,
          roles: parsedRoles,
          name: parsed.name || null,
          email: parsed.email || null,
        };
      }
    } catch { }
  }

  // 2. Check for real session cookie
  const sessionMatch = cookieHeader.match(/tius_session=([^;]+)/);
  if (sessionMatch) {
    try {
      const decoded = sessionMatch[1].includes('%') ? decodeURIComponent(sessionMatch[1]) : sessionMatch[1];
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        const parsedRoles = Array.isArray(parsed.roles)
          ? parsed.roles
          : parsed.role
            ? [parsed.role]
            : [];
        return {
          id: parsed.id || null,
          role: parsed.role || null,
          roles: parsedRoles,
          name: parsed.name || null,
          email: parsed.email || null,
        };
      }
    } catch { }
  }

  // 3. Check for simulated_role and simulated_user_id cookies
  const roleMatch = cookieHeader.match(/simulated_role=([^;]+)/);
  const idMatch = cookieHeader.match(/simulated_user_id=([^;]+)/);
  if (roleMatch || idMatch) {
    return {
      id: idMatch ? idMatch[1] : null,
      role: roleMatch ? roleMatch[1] : null,
      roles: roleMatch ? [roleMatch[1]] : [],
      name: null,
      email: null,
    };
  }

  return { id: null, role: null, roles: [], name: null, email: null };
}

/**
 * POST /api/requests
 * Creates an extra hours request.
 * Workflow:
 * - Verifies caller is HOD, SUPER_ADMIN, or IT_ADMIN.
 * - Attaches submitted_by_id = session user id.
 * - Sets teacher_id from form payload (the faculty member performing the hours).
 * - Assigns initial status = 'PENDING'.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const caller = resolveCaller(req);

    // 1. Resolve submitted_by_id
    const submittedById = caller.id || body.submitted_by_id || body.hod_id;
    if (!submittedById) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Missing authenticated submitter (HoD ID required).' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    // 2. Verify caller role (must hold HOD, SUPER_ADMIN, or IT_ADMIN — supports dual Dean+HoD users)
    const admin = createAdminClient();
    const [{ data: submitterUser, error: userError }, { data: deptHeads }, { data: deanFac }] = await Promise.all([
      admin
        .from('users')
        .select('id, name, email, role, roles, managed_faculty_id, department_id, managed_department_ids, is_active')
        .eq('id', submittedById)
        .maybeSingle(),
      admin.from('department_heads').select('department_id').eq('user_id', submittedById),
      admin.from('faculties').select('id').eq('dean_user_id', submittedById).maybeSingle(),
    ]);

    if (userError || !submitterUser) {
      return NextResponse.json(
        { success: false, error: 'Submitter profile not found in university directory.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const derivedManagedDeptIds = Array.from(
      new Set([
        ...(Array.isArray(submitterUser.managed_department_ids) ? submitterUser.managed_department_ids : []),
        ...(deptHeads || []).map((d) => d.department_id),
      ])
    ).filter(Boolean);

    const submitterRoles: UserRole[] = getEffectiveRoles({
      role: (caller.role || submitterUser.role) as UserRole,
      roles: Array.from(
        new Set([
          ...(Array.isArray(submitterUser.roles) ? submitterUser.roles : []),
          ...(Array.isArray(caller.roles) ? caller.roles : []),
        ])
      ) as UserRole[],
      managed_faculty_id: submitterUser.managed_faculty_id || deanFac?.id || null,
      managed_department_ids: derivedManagedDeptIds,
    });

    const allowedCreationRoles: UserRole[] = ['HOD', 'SUPER_ADMIN', 'IT_ADMIN'];
    const canSubmitClaim = submitterRoles.some((r) => allowedCreationRoles.includes(r));

    if (!canSubmitClaim) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Under institutional policy, single-role Teachers, Deans, Vice Deans, and Coordinators cannot submit requests. Requests must be submitted exclusively by Heads of Department (HOD) or System Administrators.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // 3. Validate required fields
    const targetTeacherId = body.teacher_id || body.user_id || submittedById;
    const rawDate = body.date || getBaghdadDateStr();
    const date = normalizeToBaghdadDateOnly(rawDate);
    const hours = Number(body.hours);

    if (!date) {
      return NextResponse.json(
        { success: false, error: 'Invalid teaching date format. Expected YYYY-MM-DD.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (isNaN(hours) || hours <= 0) {
      return NextResponse.json(
        { success: false, error: 'Invalid extra hours quantity: Hours must be greater than 0.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // 4. Resolve authoritative server-side active cycle & enforce Current + 1 Previous Cycle date bounds
    const serverCycle = await resolveServerActivePayrollCycle(admin);
    if (serverCycle.settings.is_locked && !submitterRoles.includes('SUPER_ADMIN')) {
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

    // 4.4 Official University Weekend Validation (Friday & Saturday)
    if (isUniversityWeekend(date)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // 4.5 Cumulative Weekly Extra Hours Cap Validation (Sunday to Saturday)
    const weekRange = getUniversityWeekBounds(date);

    // Fetch teacher's max weekly hours limit (default to 8.0 if unset)
    const { data: teacherProfile } = await admin
      .from('users')
      .select('id, name, max_weekly_hours, department_id')
      .eq('id', targetTeacherId)
      .maybeSingle();

    const teacherCap =
      teacherProfile?.max_weekly_hours != null ? Number(teacherProfile.max_weekly_hours) : 8.0;

    // Query non-rejected, non-expired hours for this teacher in this calendar week
    const { data: existingWeekRecords, error: weekRecordsError } = await admin
      .from('timesheets')
      .select('hours')
      .eq('teacher_id', targetTeacherId)
      .gte('date', weekRange.startDate)
      .lte('date', weekRange.endDate)
      .not('status', 'in', '("REJECTED","REJECTED_BY_DEAN","EXPIRED")');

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

    if (projectedTotal > teacherCap) {
      if (!isSpecialCondition || !specialReason) {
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
    }

    // 5. Smart 2-Stage Approval Routing (Dual Dean + HoD aware)
    let targetDeptId = body.department_id || null;
    if (!targetDeptId && body.department && typeof body.department === 'string') {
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
      targetDeptId = derivedManagedDeptIds[0] || submitterUser.department_id || teacherProfile?.department_id || null;
    }

    const smartRouting = await resolveSmartApprovalRouting({
      departmentId: targetDeptId,
      submittedById,
      teacherId: targetTeacherId,
      submitterUser: {
        id: submitterUser.id,
        role: submitterUser.role,
        roles: submitterRoles,
        managed_faculty_id: submitterUser.managed_faculty_id || deanFac?.id || null,
      },
      client: admin,
    });
    const initialStatus = smartRouting.status;

    const courseCode = (body.course_code || 'GEN').trim().toUpperCase();
    const sessionType = body.session_type || 'Instructional Extra Session';
    const notes = body.notes ? String(body.notes).trim() : '';
    let courseActivity = (body.course_activity || '').trim();

    // Strip any cycle or semester text from course_activity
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
      const stage = (matchedCourse?.stage as any)?.name;
      if (title) {
        courseActivity = `${courseCode}: ${title}${stage ? ` (${stage})` : ''}`;
      } else {
        courseActivity = `${courseCode} - ${sessionType}`;
      }
    }

    // Stamp payroll_cycle = currentActiveCycle on creation (even when dateCompleted falls in the previous cycle).
    // Coordinator approval will re-stamp the active cycle if a cycle rollover occurs before final approval.
    // Never create a request with status EXPIRED.
    const activeBillingCycleId: string | null = serverCycle.activeCycleRow?.id || null;

    const newRequest = {
      teacher_id: targetTeacherId,
      submitted_by_id: submittedById,
      hod_id: submittedById, // Retained for backward-compatibility with existing queries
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
      department: body.department || null,
      department_id: targetDeptId,
      is_special_condition: Boolean(body.is_special_condition),
      special_condition_reason: body.is_special_condition ? (body.special_condition_reason || null) : null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { data: inserted, error: insertError } = await admin
      .from('timesheets')
      .insert([newRequest])
      .select('*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status, closed_at), teacher:users!timesheets_teacher_id_fkey(*), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles, academic_title)')
      .maybeSingle();

    if (insertError) {
      console.error('[API /api/requests] Insert error:', insertError);
      return NextResponse.json(
        { success: false, error: insertError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 6. Record real submission audit log to public.audit_logs
    try {
      const teacherName = inserted?.teacher?.name || teacherProfile?.name || 'Faculty Member';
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
        actor_id: submitterUser.id,
        actor_name: submitterUser.name,
        actor_email: submitterUser.email,
        actor_role: submitterRoles.join(' + ') || submitterUser.role,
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
    console.error('[API /api/requests] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

/**
 * PATCH /api/requests
 * Mutates request status to 'APPROVED' or 'REJECTED'.
 * Security Workflow:
 * - Strictly enforces that ONLY COORDINATOR, SUPER_ADMIN, and IT_ADMIN can approve or reject.
 * - Blocks HOD, TEACHER, DEAN, VICE_DEAN, and all other roles from approving or rejecting.
 * - Records action, timestamp, and actor details to the audit_logs table.
 */
export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const caller = resolveCaller(req);

    // 1. Resolve reviewer identity & role
    const reviewerId = caller.id || body.reviewer_id || body.actor_id;
    const admin = createAdminClient();

    let reviewerRole = caller.role;
    let reviewerRoles: UserRole[] = Array.isArray(caller.roles) ? (caller.roles as UserRole[]) : [];
    let reviewerName = caller.name;
    let reviewerEmail = caller.email;
    let reviewerManagedFacultyId: string | null = null;

    if (reviewerId) {
      const [{ data: userRow }, { data: deptHeads }, { data: facRow }] = await Promise.all([
        admin
          .from('users')
          .select('id, name, role, roles, email, managed_faculty_id, managed_department_ids')
          .eq('id', reviewerId)
          .maybeSingle(),
        admin.from('department_heads').select('department_id').eq('user_id', reviewerId),
        admin.from('faculties').select('id').eq('dean_user_id', reviewerId).maybeSingle(),
      ]);
      if (userRow) {
        if (!reviewerRole) reviewerRole = userRow.role;
        if (!reviewerName) reviewerName = userRow.name;
        if (!reviewerEmail) reviewerEmail = userRow.email;
        reviewerManagedFacultyId = userRow.managed_faculty_id || facRow?.id || null;
        reviewerRoles = getEffectiveRoles({
          role: (reviewerRole || userRow.role) as UserRole,
          roles: Array.from(
            new Set([
              ...(Array.isArray(userRow.roles) ? userRow.roles : []),
              ...reviewerRoles,
            ])
          ) as UserRole[],
          managed_faculty_id: reviewerManagedFacultyId,
          managed_department_ids: Array.from(
            new Set([
              ...(Array.isArray(userRow.managed_department_ids) ? userRow.managed_department_ids : []),
              ...(deptHeads || []).map((d) => d.department_id),
            ])
          ),
        });
      }
    }
    if (reviewerRoles.length === 0 && reviewerRole) {
      reviewerRoles = [reviewerRole as UserRole];
    }

    // 2. Validate status and target IDs
    const action = (body.action || '').toUpperCase();
    let newStatus = (body.status || (action === 'RESUBMIT' ? 'PENDING' : '')).toUpperCase();

    if (action === 'DEAN_APPROVE') {
      newStatus = 'PENDING_COORDINATOR';
    } else if (action === 'DEAN_REJECT') {
      newStatus = 'REJECTED';
    }

    const isDeanAction = action === 'DEAN_APPROVE' || action === 'DEAN_REJECT';
    const isResubmit = action === 'RESUBMIT' || (newStatus === 'PENDING' && !isDeanAction);

    if (!['APPROVED', 'REJECTED', 'PAID', 'PENDING', 'PENDING_DEAN', 'PENDING_COORDINATOR'].includes(newStatus)) {
      return NextResponse.json(
        { success: false, error: "Invalid status: Must be 'APPROVED', 'REJECTED', 'PAID', 'PENDING', 'PENDING_DEAN', or 'PENDING_COORDINATOR'." },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const effectiveRole = reviewerRole || 'ANONYMOUS';

    const rawIds: string[] = body.ids || (body.id ? [body.id] : []);
    const targetIds = rawIds.filter((id) => typeof id === 'string' && id.trim().length > 0);

    if (targetIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Missing target request ID(s) to update.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // 2.1 Fetch target records to check paid immutability, departments, and historical rates
    const { data: targetRows, error: fetchTargetError } = await admin
      .from('timesheets')
      .select('id, date, status, hours, course_code, session_type, notes, teacher_id, submitted_by_id, department_id, billing_cycle_id, payroll_cycle, expiration_reason, expired_at, locked_rate_iqd, locked_exchange_rate, rejected_by_role, rejection_reason, previous_coordinator_rejection_reason, previous_coordinator_rejected_at, was_rejected_by_coordinator, billing_cycle:billing_cycles(id, cycle_name, status, start_date, end_date), teacher:users!timesheets_teacher_id_fkey(id, name, email, role, academic_title, hourly_rate, department_id)')
      .in('id', targetIds);

    if (fetchTargetError || !targetRows || targetRows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Target timesheet request(s) not found.' },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    // 2.15 Protect finalized PAID archive rows from mutation (sealed historical archives)
    const isDisbursalOnly = newStatus === 'PAID';
    const hasAlreadyPaid = targetRows.some((r: any) => String(r.status || '').toUpperCase() === 'PAID');
    if (hasAlreadyPaid && !isDisbursalOnly) {
      return NextResponse.json(
        {
          success: false,
          error: 'This request has already been finalized and Paid in Finance. Archived payroll records cannot be modified.',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // 2.2 Verify permissions
    if (isDeanAction) {
      const isSuper = hasAnyRole({ roles: reviewerRoles, role: effectiveRole as UserRole }, ['SUPER_ADMIN', 'IT_ADMIN']);
      if (!isSuper) {
        const [{ data: sysSettings }, { data: facList }] = await Promise.all([
          admin.from('system_settings').select('acting_dean_coverage_enabled, acting_dean_covered_faculty_ids').limit(1).maybeSingle(),
          admin.from('faculties').select('id, dean_user_id'),
        ]);

        const deptIds = targetRows
          .map(r => r.department_id || (Array.isArray(r.teacher) ? r.teacher[0]?.department_id : (r.teacher as any)?.department_id))
          .filter(Boolean);
        const { data: depts } = await admin.from('departments').select('id, faculty_id').in('id', deptIds);
        const facultyIds = Array.from(new Set((depts || []).map(d => d.faculty_id).filter(Boolean)));

        for (const facId of facultyIds) {
          const facRecord = (facList || []).find((f) => f.id === facId);
          const isDeanOfFac =
            reviewerRoles.includes('DEAN') &&
            (reviewerManagedFacultyId === facId || (reviewerId && facRecord?.dean_user_id === reviewerId));
          const isCoveredByActing =
            reviewerRoles.includes('COORDINATOR') &&
            sysSettings?.acting_dean_coverage_enabled === true &&
            Array.isArray(sysSettings?.acting_dean_covered_faculty_ids) &&
            sysSettings.acting_dean_covered_faculty_ids.includes(facId);

          if (!isDeanOfFac && !isCoveredByActing) {
            return NextResponse.json(
              {
                success: false,
                error: 'Forbidden: You do not possess Dean endorsement authority or active Acting Dean coverage for this faculty.',
              },
              { status: 403, headers: NO_CACHE_HEADERS }
            );
          }
        }
      }
    } else if (isResubmit) {
      const allowedResubmitRoles: UserRole[] = ['HOD', 'SUPER_ADMIN', 'IT_ADMIN'];
      if (!reviewerRoles.some((r) => allowedResubmitRoles.includes(r))) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Only Heads of Department (HOD) or System Administrators can revise and resubmit claims.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (newStatus === 'PAID') {
      const allowedPaymentRoles: UserRole[] = ['ACCOUNTANT', 'SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR'];
      if (!reviewerRoles.some((r) => allowedPaymentRoles.includes(r))) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Only Finance / Accountant or Super Admin has authority to mark requests as PAID.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    } else {
      const allowedApprovalRoles: UserRole[] = ['COORDINATOR', 'SUPER_ADMIN', 'IT_ADMIN'];
      if (!reviewerRoles.some((r) => allowedApprovalRoles.includes(r))) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Only the Academic Coordinator (or Super Admin) has authority to approve or reject requests. Heads of Department, Teachers, and other roles are strictly blocked from changing request status.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }

      if (newStatus === 'APPROVED' && !reviewerRoles.includes('SUPER_ADMIN')) {
        const hasPendingDean = targetRows.some(r => r.status === 'PENDING_DEAN');
        if (hasPendingDean) {
          return NextResponse.json(
            {
              success: false,
              error: 'Approval blocked: This claim is currently awaiting Faculty Dean endorsement (Stage 1). It must be endorsed by the Dean before final Coordinator approval.',
            },
            { status: 400, headers: NO_CACHE_HEADERS }
          );
        }
      }
    }

    // 2.2 Resolve authoritative server-side active payroll cycle & enforce active-cycle lock
    const serverCycle = await resolveServerActivePayrollCycle(admin);
    if (!reviewerRoles.includes('SUPER_ADMIN') && !isDisbursalOnly && serverCycle.settings.is_locked) {
      return NextResponse.json(
        {
          success: false,
          error: `Action blocked: The active payroll cycle (${serverCycle.activeCycle.label}) is currently locked by Finance while disbursals are finalized.`,
        },
        { status: 423, headers: NO_CACHE_HEADERS }
      );
    }

    const rejectionReason = (body.reason || body.rejection_reason || '').trim();
    const nowIso = new Date().toISOString();

    // 2.3 Resolve active exchange rate and academic rates for rate locking
    let dbRates: Array<{ title: string; hourly_rate_iqd?: number; hourly_rate?: number }> = [];
    let iqdPerUsd = 1520;
    if (newStatus === 'APPROVED' || newStatus === 'PAID') {
      const [ratesRes, sysRes] = await Promise.all([
        admin.from('academic_rates').select('title, hourly_rate_iqd, hourly_rate'),
        admin.from('system_settings').select('exchange_rate').limit(1).maybeSingle(),
      ]);
      dbRates = ratesRes.data || [];
      const rawEx = Number(sysRes.data?.exchange_rate || 152000);
      iqdPerUsd = rawEx >= 10000 ? rawEx / 100 : rawEx > 0 ? rawEx : 1520;
    }

    // 3. Perform update on timesheets
    let updatedRows: any[] = [];
    let resubmitStatusOutcome: string = 'PENDING';
    let resubmitRoutingNote: string | null = null;

    if (isResubmit) {
      // One-Click Revise & Resubmit: update record, reset status using smart dual Dean + HoD routing
      const targetId = targetIds[0];
      const existingRow = targetRows[0];
      const resubmitDate = normalizeToBaghdadDateOnly(body.date || existingRow.date) || existingRow.date;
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
            error: 'Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).',
          },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const resubmitHours = body.hours !== undefined ? Number(body.hours) : Number(existingRow.hours);
      const resubmitCourse = (body.course_code || existingRow.course_code || 'GEN').trim().toUpperCase();
      const resubmitSessionType = body.session_type || existingRow.session_type || 'Instructional Extra Session';

      // Clean notes of previous coordinator/dean rejection prefix if present
      let resubmitNotes = body.notes !== undefined ? body.notes : (existingRow.notes || '');
      resubmitNotes = resubmitNotes
        .replace(/\[Rejected by Coordinator:[^\]]*\]/g, '')
        .replace(/\[Rejected by Dean:[^\]]*\]/g, '')
        .trim();

      const existingTeacherObj: any = Array.isArray(existingRow.teacher) ? existingRow.teacher[0] : existingRow.teacher;
      const resubmitDeptId = body.department_id || existingRow.department_id || existingTeacherObj?.department_id || null;
      const resubmitSubmitterId = reviewerId || existingRow.submitted_by_id || null;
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

      if (body.department) resubmitPayload.department = body.department;
      if (body.department_id) resubmitPayload.department_id = body.department_id;
      if (body.is_special_condition !== undefined) {
        resubmitPayload.is_special_condition = Boolean(body.is_special_condition);
        resubmitPayload.special_condition_reason = body.is_special_condition ? (body.special_condition_reason || null) : null;
      }

      const { data: resubmitted, error: resubmitError } = await admin
        .from('timesheets')
        .update(resubmitPayload)
        .eq('id', targetId)
        .select('*, teacher:users!timesheets_teacher_id_fkey(*), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles, academic_title)')
        .single();

      if (resubmitError) {
        console.error('[API /api/requests PATCH resubmit] Error:', resubmitError);
        return NextResponse.json({ success: false, error: resubmitError.message }, { status: 500, headers: NO_CACHE_HEADERS });
      }

      updatedRows = [resubmitted];
    } else {
      // Normal APPROVE / REJECT / PAID workflow or DEAN_APPROVE / DEAN_REJECT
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
        // Two-Date Payroll Architecture:
        // Stamp the authoritative server-side active payrollCycle upon final Coordinator approval
        // (never trusting any client-supplied cycle) so late approvals & prior-cycle classes roll cleanly
        // into the active settlement cycle without altering closed Finance totals or archives.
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

      // If marking PAID, backfill payroll_cycle ONLY for legacy APPROVED rows missing it,
      // and never overwrite an existing stamped payroll_cycle.
      if (newStatus === 'PAID') {
        for (const r of targetRows) {
          if (!r.payroll_cycle) {
            const fallbackKey = getPayrollCycleKeyForDate(r.date) || serverCycle.activeCycleKey;
            await admin
              .from('timesheets')
              .update({ payroll_cycle: fallbackKey })
              .eq('id', r.id)
              .is('payroll_cycle', null);
          }
        }
      }

      // Update records in timesheets
      const { data: updated, error: updateError } = await admin
        .from('timesheets')
        .update(updatePayload)
        .in('id', targetIds)
        .select('*, teacher:users!timesheets_teacher_id_fkey(*), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles, academic_title)');

      if (updateError) {
        console.error('[API /api/requests PATCH] Update error:', updateError);
        return NextResponse.json(
          { success: false, error: updateError.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      updatedRows = updated || [];

      // Historical Rate Locking: Snapshot rates for each timesheet transitioning to APPROVED or PAID
      if (newStatus === 'APPROVED' || newStatus === 'PAID') {
        for (const row of updatedRows) {
          if (!row.locked_rate_iqd || Number(row.locked_rate_iqd) <= 0) {
            const teacherTitle = row.teacher?.academic_title || 'Lecturer';
            const matchedRate = dbRates.find(
              (r) => r.title && r.title.toLowerCase().trim() === teacherTitle.toLowerCase().trim()
            );
            const resolvedRateIQD = matchedRate?.hourly_rate_iqd
              ? Number(matchedRate.hourly_rate_iqd)
              : matchedRate?.hourly_rate
                ? Math.round(Number(matchedRate.hourly_rate) * iqdPerUsd)
                : Number(row.teacher?.hourly_rate || 17000);

            await admin
              .from('timesheets')
              .update({
                locked_rate_iqd: resolvedRateIQD,
                locked_exchange_rate: iqdPerUsd,
              })
              .eq('id', row.id);

            row.locked_rate_iqd = resolvedRateIQD;
            row.locked_exchange_rate = iqdPerUsd;
          }
        }
      }

      // Ensure notes are clean of legacy bracketed rejection tags
      if (newStatus === 'REJECTED' && updatedRows) {
        for (const row of updatedRows) {
          const cleanNotes = (row.notes || '')
            .replace(/\[Rejected by Coordinator:[^\]]*\]/g, '')
            .replace(/\[Rejected by Dean:[^\]]*\]/g, '')
            .trim();
          if (cleanNotes !== row.notes) {
            await admin
              .from('timesheets')
              .update({ notes: cleanNotes })
              .eq('id', row.id);
            row.notes = cleanNotes;
          }
        }
      }
    }

    // 4. Record real audit entries to public.audit_logs
    try {
      if (updatedRows && updatedRows.length > 0) {
        for (const row of updatedRows) {
          const teacherName = row.teacher?.name || 'Faculty Member';
          const courseCode = row.course_code || row.subject || row.course_name || 'GEN';
          const hoursNum = Number(row.hours) || 0;
          const targetLabel = `${teacherName} (${courseCode} • ${hoursNum.toFixed(1)} hrs)`;

          let summary = '';
          let actionType = 'STATUS_UPDATED';

          if (isResubmit) {
            summary = `Request Resubmitted: Rejected → ${resubmitStatusOutcome === 'PENDING_DEAN' ? 'Pending Dean Review' : 'Pending Coordinator Review'} (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)${resubmitRoutingNote ? ` — ${resubmitRoutingNote}` : ''}`;
            actionType = 'REQUEST_RESUBMITTED';
          } else if (action === 'DEAN_APPROVE') {
            summary = `Dean Endorsement: Pending Dean → Pending Coordinator (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)`;
            actionType = 'DEAN_APPROVED';
          } else if (action === 'DEAN_REJECT') {
            summary = `Dean Rejection: Pending Dean → Rejected (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs) - Reason: ${rejectionReason || 'No reason specified'}`;
            actionType = 'DEAN_REJECTED';
          } else if (newStatus === 'APPROVED') {
            summary = `Coordinator Final Approval: Pending → Approved (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)`;
            actionType = updatedRows.length > 1 ? 'BATCH_APPROVE_REQUEST' : 'STATUS_APPROVED';
          } else if (newStatus === 'REJECTED') {
            summary = `Coordinator Rejection: Pending → Rejected (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs) - Reason: ${rejectionReason || 'No reason specified'}`;
            actionType = 'STATUS_REJECTED';
          } else {
            summary = `Status: Approved → Paid disbursal (${teacherName} • ${courseCode} • ${hoursNum.toFixed(1)} hrs)`;
            actionType = 'MARK_PAID_DISBURSAL';
          }

          await logAuditEvent({
            action_type: actionType,
            category: newStatus === 'PAID' ? 'FINANCE' : 'WORKFLOW',
            entity_type: 'timesheet',
            entity_id: row.id,
            actor_id: reviewerId || null,
            actor_name: reviewerName || (isResubmit ? 'Head of Department' : newStatus === 'PAID' ? 'Finance Officer' : 'Academic Coordinator'),
            actor_email: reviewerEmail || null,
            actor_role: reviewerRoles.join(' + ') || effectiveRole,
            target_label: targetLabel,
            summary,
            old_values: { status: isResubmit ? 'REJECTED' : 'PENDING' },
            new_values: {
              status: isResubmit ? resubmitStatusOutcome : newStatus,
              dean_endorsement_note: isResubmit
                ? resubmitRoutingNote
                : action === 'DEAN_APPROVE'
                  ? 'Endorsed by Faculty Dean'
                  : null,
              hours: hoursNum,
              course: courseCode,
              rejection_reason: rejectionReason || null,
            },
            details: {
              previous_status: isResubmit ? 'REJECTED' : 'PENDING',
              new_status: isResubmit ? resubmitStatusOutcome : newStatus,
              dean_endorsement_note: isResubmit
                ? resubmitRoutingNote
                : action === 'DEAN_APPROVE'
                  ? 'Endorsed by Faculty Dean'
                  : null,
              rejection_reason: rejectionReason || null,
              batch_count: updatedRows.length,
            },
          });
        }
      }
    } catch (auditErr) {
      console.warn('[API /api/requests PATCH] Audit log error:', auditErr);
    }

    return NextResponse.json(
      {
        success: true,
        count: targetIds.length,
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
 * Retrieves extra hours requests with optional filters.
 */
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const departmentId = searchParams.get('department_id');
    const facultyId = searchParams.get('faculty_id');
    const teacherId = searchParams.get('teacher_id');
    const submittedById = searchParams.get('submitted_by_id');
    const status = searchParams.get('status');
    const startDate = searchParams.get('start_date');
    const endDate = searchParams.get('end_date');

    const caller = resolveCaller(req);
    const forFinance = searchParams.get('for_finance') === 'true' || (caller.role === 'ACCOUNTANT' && (!caller.roles || caller.roles.length <= 1));

    const admin = createAdminClient();
    let query = admin
      .from('timesheets')
      .select('*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status, closed_at), teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, roles, managed_faculty_id, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, roles, academic_title)')
      .order('created_at', { ascending: false })
      .order('date', { ascending: false });

    if (facultyId && facultyId !== 'ALL') {
      const { data: deptRows } = await admin
        .from('departments')
        .select('id')
        .eq('faculty_id', facultyId);
      const deptIds = (deptRows || []).map((d) => d.id).filter(Boolean);
      if (deptIds.length > 0) {
        query = query.in('department_id', deptIds);
      } else {
        return NextResponse.json({ success: true, data: [] }, { headers: NO_CACHE_HEADERS });
      }
    } else if (departmentId && departmentId !== 'ALL') {
      query = query.eq('department_id', departmentId);
    }
    if (teacherId) {
      query = query.eq('teacher_id', teacherId);
    }
    if (submittedById) {
      query = query.eq('submitted_by_id', submittedById);
    }
    if (startDate) {
      query = query.gte('date', startDate);
    }
    if (endDate) {
      query = query.lte('date', endDate);
    }

    if (forFinance) {
      // Strict Finance & Payroll Visibility Gate:
      // Finance and Payroll Officers ONLY receive requests that have been accepted by the Academic Coordinator ('APPROVED' or 'PAID').
      // Requests with status === 'PENDING' or status === 'REJECTED' are completely invisible.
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

    const rows = (data || []) as any[];

    // Dynamic Recalculation on Queue Load:
    // For every pending request, dynamically calculate the sum of all currently approved/endorsed
    // hours for that specific faculty member in that specific calendar week.
    if (rows.length > 0) {
      const teacherIds = Array.from(new Set(rows.map((r: any) => r.teacher_id).filter(Boolean)));

      let allActiveRecords: any[] = [];
      if (teacherIds.length > 0) {
        const { data: activeRecs } = await admin
          .from('timesheets')
          .select('id, teacher_id, date, hours, status')
          .in('teacher_id', teacherIds)
          .in('status', ['PENDING_COORDINATOR', 'APPROVED', 'PAID']);
        allActiveRecords = activeRecs || [];
      }

      // Fetch official course registry to strictly bind course titles and stages
      const { data: coursesRows } = await admin
        .from('courses')
        .select('code, course_code, name, course_name, stage:stages(name, level)');

      const coursesMap = new Map<string, { code: string; title: string; stage?: string }>();
      (coursesRows || []).forEach((c: any) => {
        const code = (c.course_code || c.code || '').trim().toUpperCase();
        if (code) {
          coursesMap.set(code, {
            code,
            title: c.course_name || c.name || '',
            stage: (c.stage as any)?.name || '',
          });
        }
      });

      const annotatedRows = rows.map((row: any) => {
        const teacherCap =
          row.teacher?.max_weekly_hours != null ? Number(row.teacher.max_weekly_hours) : 8.0;
        const rowHours = Number(row.hours || 0);

        const code = (row.course_code || '').trim().toUpperCase();
        const official = coursesMap.get(code);
        const stageMatch = (row.course_activity || '').match(/\((Stage\s*\d+|Postgraduate[^)]*)\)/i);
        const stageName = stageMatch ? stageMatch[1] : (official?.stage || '');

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

        // Relevant approved/endorsed statuses:
        // For PENDING_DEAN: A claim is endorsed if it reached PENDING_COORDINATOR, APPROVED, or PAID
        // For PENDING_COORDINATOR: A claim is approved if it reached APPROVED or PAID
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

        const isPendingReview = ['PENDING', 'PENDING_DEAN', 'PENDING_COORDINATOR', 'PENDING_HOD_APPROVAL'].includes(row.status);
        const dynamicWeeklyTotal = isPendingReview ? Number((priorApprovedHours + rowHours).toFixed(1)) : Number(priorApprovedHours.toFixed(1));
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
