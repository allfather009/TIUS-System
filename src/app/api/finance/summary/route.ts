import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';
import { ensureActiveCycleAndExpirePending } from '@/lib/services/serverBillingCycleService';
import { resolveCanonicalHourlyRateIqd } from '@/lib/services/rateService';
import { getIqdPerUsd } from '@/lib/utils/currency';
import {
  formatPayrollCycleKey,
  formatTIUCycleDateRange,
  getPriorCycleClassInfo,
  parsePayrollCycleKey,
  resolveEffectivePayrollCycleKey,
} from '@/lib/utils';
import {
  DepartmentPayrollGroup,
  EMPTY_PAYROLL_DATA,
  PayrollDisbursalSummary,
  PayrollFacultyRow,
  TimesheetBreakdownEntry,
} from '@/types/payroll';
import { PayrollSettings } from '@/types/database';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface HistoricalCycleOption {
  label: string;
  value: string;
  startDate: string;
  endDate: string;
  count: number;
}

interface RawTimesheetTeacher {
  id: string;
  name: string;
  email: string;
  department_id?: string | null;
  department_ids?: string[] | null;
  department?: { id?: string | null; name?: string | null } | string | string[] | null;
  departments?: string[] | null;
  employment_type?: string | null;
  academic_title?: string | null;
  role?: string | null;
  hourly_rate?: number | null;
}

interface RawFinanceTimesheet {
  id: string;
  date: string;
  hours: number | string | null;
  status: string;
  department_id?: string | null;
  department?: string | null;
  course_activity?: string | null;
  course_code?: string | null;
  session_type?: string | null;
  notes?: string | null;
  created_at?: string | null;
  approved_at?: string | null;
  updated_at?: string | null;
  submitted_by_id?: string | null;
  dean_approved_by?: string | null;
  dean_approved_at?: string | null;
  billing_cycle_id?: string | null;
  payroll_cycle?: string | null;
  locked_rate_iqd?: number | string | null;
  locked_hourly_rate?: number | string | null;
  locked_exchange_rate?: number | string | null;
  billing_cycle?: {
    id: string;
    cycle_name?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    status?: string | null;
  } | null;
  teacher?: RawTimesheetTeacher | null;
  submitted_by?: { id?: string; name?: string | null } | null;
  dean_approver?: { id?: string; name?: string | null } | null;
}

function formatCycleDatesLabel(startDateStr: string, endDateStr: string): string {
  if (!startDateStr || !endDateStr) return 'Active Cycle';
  const range = formatTIUCycleDateRange(startDateStr, endDateStr);
  return range ? `Active Cycle: ${range}` : `Active Cycle: ${startDateStr} - ${endDateStr}`;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    const { searchParams } = new URL(req.url);
    const rawStatusParam = (searchParams.get('status') || 'APPROVED').trim().toUpperCase();
    const forReport = searchParams.get('for_report') === 'true';
    const monthParam = (searchParams.get('month') || '').trim();
    const startDateParam = (searchParams.get('startDate') || '').trim();
    const endDateParam = (searchParams.get('endDate') || '').trim();
    const overrideCycleName = (searchParams.get('overrideCycleName') || '').trim();

    // Determine safe statuses
    const ALLOWED_FINANCE_STATUSES = ['APPROVED', 'PAID'];
    let safeStatus: string[] = [];
    if (rawStatusParam === 'ALL') {
      safeStatus = ['APPROVED', 'PAID'];
    } else {
      safeStatus = Array.from(
        new Set(
          rawStatusParam
            .split(',')
            .map((s) => s.trim())
            .filter((s) => ALLOWED_FINANCE_STATUSES.includes(s))
        )
      );
    }
    if (safeStatus.length === 0) {
      safeStatus = ['APPROVED'];
    }

    const isPaidOnly = safeStatus.length === 1 && safeStatus[0] === 'PAID';
    const isAllStatuses = safeStatus.length === 2;

    // Permission gate
    if (forReport) {
      if (!hasEffectivePermission(session, 'can_generate_payroll_report')) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Generate Payroll Report permission (can_generate_payroll_report) is required.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (isPaidOnly) {
      if (!hasEffectivePermission(session, 'can_view_payment_archive')) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Payment Archive permission (can_view_payment_archive) is required.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    } else if (isAllStatuses) {
      if (
        !hasEffectivePermission(session, 'can_view_finance') ||
        !hasEffectivePermission(session, 'can_view_payment_archive')
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Forbidden: Both Payroll & Finance Portal (can_view_finance) and Payment Archive (can_view_payment_archive) permissions are required to query combined statuses.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    } else {
      if (!hasEffectivePermission(session, 'can_view_finance')) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Payroll & Finance Portal permission (can_view_finance) is required.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    const admin = createAdminClient();
    const synced = await ensureActiveCycleAndExpirePending(admin);
    const settingsObj: PayrollSettings = {
      id: synced.settings.id,
      auto_lock: true,
      auto_cycle_day: synced.settings.auto_cycle_day,
      start_date: synced.settings.start_date,
      end_date: synced.settings.end_date,
      is_locked: synced.settings.is_locked,
      cycle_name: synced.settings.cycle_name,
      active_cycle_id: synced.settings.active_cycle_id,
      active_cycle: synced.activeCycleRow,
      updated_at: synced.settings.updated_at,
    };

    const [
      { data: timesheetsRaw, error: tsErr },
      { data: ratesRaw },
      { data: departmentsRaw },
      { data: facultiesRaw },
      { data: sysRaw },
      { data: callerRow },
    ] = await Promise.all([
      admin
        .from('timesheets')
        .select(
          '*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status), teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, academic_title)'
        )
        .in('status', safeStatus)
        .order('created_at', { ascending: false })
        .order('date', { ascending: false }),
      admin.from('academic_rates').select('title, hourly_rate, hourly_rate_iqd, is_active'),
      admin.from('departments').select('id, name, code, faculty_id'),
      admin.from('faculties').select('id, dean_user_id'),
      admin.from('system_settings').select('base_currency, exchange_rate, iqd_cash_rounding_step').eq('id', 1).maybeSingle(),
      admin.from('users').select('id, department_id, department_ids, managed_department_ids').eq('id', session.user.id).maybeSingle(),
    ]);

    if (tsErr) {
      return NextResponse.json(
        { success: false, error: tsErr.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const dbRates = (ratesRaw || []) as {
      title: string;
      hourly_rate: number;
      hourly_rate_iqd?: number;
      is_active?: boolean;
    }[];
    const dbDepartments = (departmentsRaw || []) as {
      id: string;
      name: string;
      code?: string;
      faculty_id?: string | null;
    }[];

    const rawExchangeRate = Number(sysRaw?.exchange_rate || 150000);
    const baseCurrency = (sysRaw?.base_currency === 'USD' ? 'USD' : 'IQD') as 'USD' | 'IQD';
    const roundingStep = Number(sysRaw?.iqd_cash_rounding_step || 250);
    const iqdPerUsd = getIqdPerUsd(rawExchangeRate);

    // Department scoping (fail closed if !can_view_all_departments and no dept/faculty resolved)
    const isSuperAdmin = session.user.roles.includes('SUPER_ADMIN');
    const canViewAllDepartments =
      isSuperAdmin || hasEffectivePermission(session, 'can_view_all_departments');

    const allowedDeptIds = new Set<string>();
    if (!canViewAllDepartments) {
      for (const dId of session.user.managed_department_ids) {
        if (dId) allowedDeptIds.add(dId);
      }
      if (session.user.department_id) {
        allowedDeptIds.add(session.user.department_id);
      }
      if (callerRow?.department_id) {
        allowedDeptIds.add(String(callerRow.department_id));
      }
      if (Array.isArray(callerRow?.department_ids)) {
        for (const dId of callerRow.department_ids) {
          if (dId) allowedDeptIds.add(String(dId));
        }
      }
      if (Array.isArray(callerRow?.managed_department_ids)) {
        for (const dId of callerRow.managed_department_ids) {
          if (dId) allowedDeptIds.add(String(dId));
        }
      }
      if (session.user.roles.includes('DEAN')) {
        const deanFacultyIds = new Set<string>(
          [
            session.user.managed_faculty_id,
            ...(facultiesRaw || [])
              .filter((f) => f.dean_user_id === session.user.id)
              .map((f) => f.id),
          ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        );
        for (const d of dbDepartments) {
          if (d.faculty_id && deanFacultyIds.has(d.faculty_id)) {
            allowedDeptIds.add(d.id);
          }
        }
      }
    }

    const resolveDeptForTimesheet = (ts: RawFinanceTimesheet) => {
      const teacher = ts.teacher;
      const matchedDept = dbDepartments.find((d) => {
        if (ts.department_id && d.id === ts.department_id) return true;
        if (
          ts.department &&
          (d.name.toLowerCase() === ts.department.toLowerCase() ||
            (d.code && d.code.toLowerCase() === ts.department.toLowerCase()))
        ) {
          return true;
        }
        if (teacher?.department_id && d.id === teacher.department_id) return true;
        if (
          teacher?.department &&
          !Array.isArray(teacher.department) &&
          typeof teacher.department === 'object'
        ) {
          if (teacher.department.id && d.id === teacher.department.id) return true;
          if (
            teacher.department.name &&
            d.name.toLowerCase() === teacher.department.name.toLowerCase()
          ) {
            return true;
          }
        }
        if (
          typeof teacher?.department === 'string' &&
          d.name.toLowerCase() === teacher.department.toLowerCase()
        ) {
          return true;
        }
        if (
          Array.isArray(teacher?.department) &&
          teacher.department.some((dn: string) => dn && d.name.toLowerCase() === dn.toLowerCase())
        ) {
          return true;
        }
        if (
          Array.isArray(teacher?.departments) &&
          teacher.departments.some((dn: string) => dn && d.name.toLowerCase() === dn.toLowerCase())
        ) {
          return true;
        }
        if (Array.isArray(teacher?.department_ids) && teacher.department_ids.includes(d.id)) {
          return true;
        }
        return false;
      });

      const teacherDeptObjName =
        teacher?.department &&
        !Array.isArray(teacher.department) &&
        typeof teacher.department === 'object'
          ? teacher.department.name
          : null;

      const deptId = matchedDept
        ? matchedDept.id
        : ts.department_id || teacher?.department_id || 'unassigned';
      const deptName = matchedDept
        ? matchedDept.name
        : ts.department ||
          teacherDeptObjName ||
          (typeof teacher?.department === 'string' ? teacher.department : '') ||
          'General Academic Department';

      return { deptId, deptName };
    };

    const typedTimesheetsRaw = (timesheetsRaw || []) as unknown as RawFinanceTimesheet[];

    const scopedTimesheets = typedTimesheetsRaw.filter((ts) => {
      if (!ts.teacher) return false;
      if (canViewAllDepartments) return true;
      if (allowedDeptIds.size === 0) return false;
      const { deptId } = resolveDeptForTimesheet(ts);
      return allowedDeptIds.has(deptId);
    });

    // Build HistoricalCycleOption[] from scopedTimesheets
    const activeCycleLabel = formatCycleDatesLabel(settingsObj.start_date, settingsObj.end_date);
    const activeCycleKey = formatPayrollCycleKey(settingsObj.start_date, settingsObj.end_date);

    let activeCount = 0;
    const cycleCountMap = new Map<string, number>();
    let totalScopedCount = 0;

    for (const t of scopedTimesheets) {
      totalScopedCount++;
      const cycleKey = resolveEffectivePayrollCycleKey(t);
      if (cycleKey) {
        cycleCountMap.set(cycleKey, (cycleCountMap.get(cycleKey) || 0) + 1);
        if (activeCycleKey && cycleKey === activeCycleKey) {
          activeCount++;
        }
      }
    }

    if (activeCycleKey && !cycleCountMap.has(activeCycleKey)) {
      cycleCountMap.set(activeCycleKey, activeCount);
    }

    const cycles: HistoricalCycleOption[] = [];
    if (isPaidOnly) {
      cycles.push({
        label: 'All Archived Cycles',
        value: 'all',
        startDate: '',
        endDate: '',
        count: totalScopedCount,
      });
      if (activeCycleKey) {
        cycles.push({
          label: `${activeCycleLabel} (Settled)`,
          value: 'active',
          startDate: settingsObj.start_date,
          endDate: settingsObj.end_date,
          count: activeCount,
        });
      }
    } else {
      cycles.push(
        {
          label: activeCycleLabel,
          value: 'active',
          startDate: settingsObj.start_date,
          endDate: settingsObj.end_date,
          count: activeCount,
        },
        {
          label: 'All Active Approved',
          value: 'all',
          startDate: '',
          endDate: '',
          count: totalScopedCount,
        }
      );
    }

    const sortedCycleKeys = Array.from(cycleCountMap.keys()).sort().reverse();
    for (const key of sortedCycleKeys) {
      if (key === activeCycleKey) continue;
      const parsed = parsePayrollCycleKey(key);
      if (!parsed) continue;
      const endYear = parsed.endDate.slice(0, 4);
      cycles.push({
        label: `${parsed.rangeLabel}, ${endYear}`,
        value: key,
        startDate: parsed.startDate,
        endDate: parsed.endDate,
        count: cycleCountMap.get(key) || 0,
      });
    }

    // Filter scopedTimesheets by requested cycle/month
    const parsedOptionCycle = monthParam ? parsePayrollCycleKey(monthParam) : null;
    const displayCycleName =
      overrideCycleName || (parsedOptionCycle ? parsedOptionCycle.label : activeCycleLabel);

    let filterStartDate: string | undefined;
    let filterEndDate: string | undefined;
    if (startDateParam && endDateParam) {
      filterStartDate = startDateParam;
      filterEndDate = endDateParam;
    } else if (parsedOptionCycle) {
      filterStartDate = parsedOptionCycle.startDate;
      filterEndDate = parsedOptionCycle.endDate;
    } else if (
      monthParam &&
      monthParam !== 'all' &&
      monthParam !== 'active' &&
      /^\d{4}-\d{2}$/.test(monthParam)
    ) {
      const [yearStr, monthStr] = monthParam.split('-');
      const year = parseInt(yearStr, 10);
      const monthIdx = parseInt(monthStr, 10) - 1;
      const lastDay = new Date(year, monthIdx + 1, 0).getDate();
      filterStartDate = `${monthParam}-01`;
      filterEndDate = `${monthParam}-${String(lastDay).padStart(2, '0')}`;
    }

    const explicitKey =
      monthParam && parsePayrollCycleKey(monthParam)
        ? monthParam
        : filterStartDate && filterEndDate
        ? formatPayrollCycleKey(filterStartDate, filterEndDate)
        : '';

    const timesheets = scopedTimesheets.filter((ts) => {
      if (!monthParam || monthParam === 'all') return true;
      const tsCycleKey = resolveEffectivePayrollCycleKey(ts);

      if (monthParam === 'active') {
        if (activeCycleKey && tsCycleKey) {
          return tsCycleKey === activeCycleKey;
        }
        if (settingsObj.active_cycle_id && ts.billing_cycle_id) {
          return String(ts.billing_cycle_id) === String(settingsObj.active_cycle_id);
        }
        return false;
      }

      if (explicitKey && tsCycleKey) {
        return tsCycleKey === explicitKey;
      }

      const parsedCycle = parsePayrollCycleKey(tsCycleKey);
      if (parsedCycle) {
        return parsedCycle.endDate.slice(0, 7) === monthParam;
      }
      return false;
    });

    if (timesheets.length === 0) {
      const emptySummary: PayrollDisbursalSummary = {
        ...EMPTY_PAYROLL_DATA,
        cycleName: displayCycleName,
        activeCycleLabel,
        closingDate: filterEndDate || settingsObj.end_date || '',
        settings: settingsObj,
      };
      return NextResponse.json(
        {
          success: true,
          summary: emptySummary,
          cycles,
          base_currency: baseCurrency,
          exchange_rate: rawExchangeRate,
          iqd_cash_rounding_step: roundingStep,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    const deptMap = new Map<
      string,
      {
        id: string;
        name: string;
        teacherRows: Map<string, PayrollFacultyRow>;
      }
    >();

    let totalHours = 0;
    let totalGross = 0;
    let ftHours = 0;
    let ptHours = 0;

    for (const ts of timesheets) {
      const teacher = ts.teacher;
      if (!teacher) continue;

      const { deptId, deptName } = resolveDeptForTimesheet(ts);
      const hours = Number(ts.hours) || 0;

      const rawLocked =
        ts.locked_rate_iqd != null && Number(ts.locked_rate_iqd) > 0
          ? Number(ts.locked_rate_iqd)
          : ts.locked_hourly_rate != null && Number(ts.locked_hourly_rate) > 0
          ? Number(ts.locked_hourly_rate)
          : null;
      const normalizedLockedRateIqd =
        rawLocked != null
          ? rawLocked <= 1000
            ? Math.round(rawLocked * iqdPerUsd)
            : Math.round(rawLocked)
          : null;

      const effectiveTsRate = resolveCanonicalHourlyRateIqd(
        teacher,
        dbRates,
        rawExchangeRate,
        normalizedLockedRateIqd
      );

      const isFT = teacher.employment_type === 'FULL_TIME';
      totalHours += hours;
      if (isFT) ftHours += hours;
      else ptHours += hours;

      const submitterName =
        ts.submitted_by?.name ||
        (ts.submitted_by_id && ts.teacher?.id === ts.submitted_by_id
          ? ts.teacher.name
          : 'Head of Department');
      const approvedByName = 'Academic Coordinator';
      const deanApproverName =
        ts.dean_approver?.name || (ts.dean_approved_by ? 'Faculty Dean' : undefined);

      if (!deptMap.has(deptId)) {
        deptMap.set(deptId, {
          id: deptId,
          name: deptName,
          teacherRows: new Map(),
        });
      }

      const deptGroup = deptMap.get(deptId)!;
      if (!deptGroup.teacherRows.has(teacher.id)) {
        const initials = teacher.name
          ? teacher.name
              .split(' ')
              .map((n: string) => n[0])
              .join('')
              .slice(0, 2)
              .toUpperCase()
          : 'FM';

        deptGroup.teacherRows.set(teacher.id, {
          id: `row-${teacher.id}`,
          teacherId: teacher.id,
          timesheetIds: [],
          timesheetEntries: [],
          name: teacher.name,
          email: teacher.email,
          avatarInitials: initials,
          avatarBgColor: 'blue',
          contractType: isFT ? 'Full-Time' : 'Part-Time',
          approvedRate: effectiveTsRate,
          billedHours: 0,
          calculatedGross: 0,
          requestedAt: ts.created_at,
          approvedAt: ts.approved_at || ts.updated_at,
          submittedByName: submitterName,
          approvedByName,
          endorsedByDeanName: deanApproverName,
          deanApprovedAt: ts.dean_approved_at || null,
          status: ts.status === 'PAID' ? 'Paid' : 'Approved',
          departmentName: deptName,
          academicRank: teacher.academic_title || 'Lecturer',
          hasPriorCycleEntries: false,
          priorCycleLabels: [],
        });
      }

      const teacherRow = deptGroup.teacherRows.get(teacher.id)!;
      teacherRow.billedHours += hours;
      teacherRow.calculatedGross += Math.round(hours * effectiveTsRate);
      teacherRow.approvedRate = effectiveTsRate;
      teacherRow.timesheetIds.push(ts.id);
      if (!teacherRow.submittedByName && submitterName) {
        teacherRow.submittedByName = submitterName;
      }
      if (!teacherRow.endorsedByDeanName && deanApproverName) {
        teacherRow.endorsedByDeanName = deanApproverName;
        teacherRow.deanApprovedAt = ts.dean_approved_at || null;
      }

      const tsCycleKey = resolveEffectivePayrollCycleKey(ts);
      const priorInfo = getPriorCycleClassInfo(ts.date, tsCycleKey);
      if (priorInfo.isPriorCycle && priorInfo.auditLabel) {
        teacherRow.hasPriorCycleEntries = true;
        if (!teacherRow.priorCycleLabels) teacherRow.priorCycleLabels = [];
        if (!teacherRow.priorCycleLabels.includes(priorInfo.auditLabel)) {
          teacherRow.priorCycleLabels.push(priorInfo.auditLabel);
        }
      }

      const breakdownEntry: TimesheetBreakdownEntry = {
        id: ts.id,
        date: ts.date,
        hours,
        activityDescription: ts.course_activity || ts.notes || 'Extra Teaching Session',
        courseCode: ts.course_code || undefined,
        sessionType: ts.session_type || undefined,
        status: ts.status,
        notes: ts.notes || undefined,
        createdAt: ts.created_at || undefined,
        approvedAt: ts.approved_at || ts.updated_at || undefined,
        submittedByName: submitterName,
        approvedByName,
        endorsedByDeanName: deanApproverName,
        deanApprovedAt: ts.dean_approved_at || null,
        lockedRateIQD: ts.locked_rate_iqd != null ? Number(ts.locked_rate_iqd) : null,
        lockedExchangeRate:
          ts.locked_exchange_rate != null ? Number(ts.locked_exchange_rate) : null,
        payrollCycle: tsCycleKey || null,
        isPriorCycleClass: priorInfo.isPriorCycle,
        priorCycleLabel: priorInfo.auditLabel || undefined,
      };
      teacherRow.timesheetEntries.push(breakdownEntry);

      if (
        ts.created_at &&
        (!teacherRow.requestedAt || new Date(ts.created_at) < new Date(teacherRow.requestedAt))
      ) {
        teacherRow.requestedAt = ts.created_at;
      }
      const tsApproved = ts.approved_at || ts.updated_at;
      if (
        tsApproved &&
        (!teacherRow.approvedAt || new Date(tsApproved) > new Date(teacherRow.approvedAt))
      ) {
        teacherRow.approvedAt = tsApproved;
      }
      if (ts.status === 'PAID') {
        teacherRow.status = 'Paid';
      }
    }

    const departmentGroups: DepartmentPayrollGroup[] = [];
    let totalEligibleTeachers = 0;

    deptMap.forEach((dept) => {
      const rows = Array.from(dept.teacherRows.values());
      rows.forEach((r) => {
        r.timesheetEntries.sort((a, b) => {
          const timeA = new Date(a.createdAt || a.date).getTime();
          const timeB = new Date(b.createdAt || b.date).getTime();
          return timeB - timeA;
        });
      });

      rows.sort((a, b) =>
        (a.name || '').localeCompare(b.name || '', undefined, {
          sensitivity: 'base',
          numeric: true,
        })
      );

      const totalDeptHours = rows.reduce((acc, r) => acc + r.billedHours, 0);
      const subtotalGross = rows.reduce((acc, r) => acc + r.calculatedGross, 0);
      totalGross += subtotalGross;
      totalEligibleTeachers += rows.length;

      departmentGroups.push({
        id: dept.id,
        name: dept.name,
        facultyCount: rows.length,
        totalDeptHours,
        subtotalGross,
        hodSignedStatus: 'Coordinator: Approved & Audited',
        isInitiallyExpanded: true,
        rows,
      });
    });

    departmentGroups.sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, {
        sensitivity: 'base',
        numeric: true,
      })
    );

    const summary: PayrollDisbursalSummary = {
      cycleName: displayCycleName,
      activeCycleLabel,
      closingDate: filterEndDate || settingsObj.end_date || '',
      totalExtraHoursBilled: totalHours,
      hoursBreakdownFT: ftHours,
      hoursBreakdownPT: ptHours,
      hoursTrendPercent: 0,
      totalPayrollUSD: totalGross,
      avgPayoutPerTeacher: totalEligibleTeachers > 0 ? totalGross / totalEligibleTeachers : 0,
      eligibleTeachersCount: totalEligibleTeachers,
      finalizedCount: totalEligibleTeachers,
      pendingDisbursalCount: 0,
      verificationPercent: 100,
      auditSignOffSummary: `${departmentGroups.length}/${departmentGroups.length} Coordinator Approved • Ready for Disbursal`,
      batchReferenceId: `TIU-PR-${Date.now().toString().slice(-6)}`,
      departments: departmentGroups,
      settings: settingsObj,
    };

    return NextResponse.json(
      {
        success: true,
        summary,
        cycles,
        base_currency: baseCurrency,
        exchange_rate: rawExchangeRate,
        iqd_cash_rounding_step: roundingStep,
      },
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
