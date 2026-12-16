import { createClient } from '@/lib/supabase/client';
import {
  PayrollDisbursalSummary,
  DepartmentPayrollGroup,
  PayrollFacultyRow,
  TimesheetBreakdownEntry,
  EMPTY_PAYROLL_DATA,
} from '@/types/payroll';
import { getPayrollSettings, formatCycleDates } from './payrollSettingsService';
import { getSystemSettings } from './systemSettingsService';
import { getRateForTitle, getRateIqdForTitle } from './rateService';
import { formatSplitCashPayout, getIqdPerUsd } from '@/lib/utils/currency';
import {
  formatPayrollCycleKey,
  getPriorCycleClassInfo,
  parsePayrollCycleKey,
  resolveEffectivePayrollCycleKey,
} from '@/lib/utils';

export interface GetPayrollOptions {
  status?: 'APPROVED' | 'PAID' | ('APPROVED' | 'PAID')[];
  month?: string; // e.g. '2026-10' or '2024-10'
  startDate?: string;
  endDate?: string;
  overrideCycleName?: string;
}

export interface HistoricalCycleOption {
  label: string;
  value: string;
  startDate: string;
  endDate: string;
  count: number;
}

export async function getPayrollDisbursalSummary(
  optionsOrCycleName?: string | GetPayrollOptions
): Promise<PayrollDisbursalSummary> {
  try {
    const options: GetPayrollOptions =
      typeof optionsOrCycleName === 'string'
        ? { overrideCycleName: optionsOrCycleName }
        : optionsOrCycleName || {};

    const [settings, sysSettings] = await Promise.all([
      getPayrollSettings(),
      getSystemSettings(),
    ]);
    const iqdPerUsd = getIqdPerUsd(sysSettings.exchange_rate);
    const activeCycleLabel = formatCycleDates(settings.start_date, settings.end_date);
    const parsedOptionCycle = options.month ? parsePayrollCycleKey(options.month) : null;
    const displayCycleName =
      options.overrideCycleName || (parsedOptionCycle ? parsedOptionCycle.label : activeCycleLabel);
    const supabase = createClient();

    // Enforce strict Finance & Payroll Visibility Gate:
    // Only coordinator-approved requests ('APPROVED' or subsequent payout states 'PAID') can ever be retrieved.
    // 'PENDING' and 'REJECTED' requests must be completely invisible to the Accountant/Finance portal.
    const ALLOWED_FINANCE_STATUSES = ['APPROVED', 'PAID'];
    let safeStatus: string[] = [];
    if (Array.isArray(options.status)) {
      safeStatus = options.status.filter((s) => ALLOWED_FINANCE_STATUSES.includes(s));
    } else if (options.status && ALLOWED_FINANCE_STATUSES.includes(options.status)) {
      safeStatus = [options.status];
    } else {
      safeStatus = ['APPROVED'];
    }
    if (safeStatus.length === 0) {
      safeStatus = ['APPROVED'];
    }

    // Determine date boundaries
    let filterStartDate: string | undefined = undefined;
    let filterEndDate: string | undefined = undefined;

    if (options.startDate && options.endDate) {
      filterStartDate = options.startDate;
      filterEndDate = options.endDate;
    } else if (parsedOptionCycle) {
      filterStartDate = parsedOptionCycle.startDate;
      filterEndDate = parsedOptionCycle.endDate;
    } else if (options.month && options.month !== 'all' && options.month !== 'active' && /^\d{4}-\d{2}$/.test(options.month)) {
      const [yearStr, monthStr] = options.month.split('-');
      const year = parseInt(yearStr, 10);
      const monthIdx = parseInt(monthStr, 10) - 1;
      const lastDay = new Date(year, monthIdx + 1, 0).getDate();
      filterStartDate = `${options.month}-01`;
      filterEndDate = `${options.month}-${String(lastDay).padStart(2, '0')}`;
    }

    // Build Supabase query strictly gated to coordinator-approved / paid requests.
    // We fetch timesheets (including payroll_cycle & billing_cycle), academic rates, and departments concurrently.
    const [timesheetsRes, academicRatesRes, departmentsRes] = await Promise.all([
      supabase
        .from('timesheets')
        .select('*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status), teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, academic_title)')
        .in('status', safeStatus)
        .order('created_at', { ascending: false })
        .order('date', { ascending: false }),
      supabase.from('academic_rates').select('title, hourly_rate, hourly_rate_iqd, is_active'),
      supabase.from('departments').select('id, name, code'),
    ]);

    const rawTimesheets = timesheetsRes.data || [];
    const error = timesheetsRes.error;
    const dbRates = (academicRatesRes.data || []) as { title: string; hourly_rate: number; hourly_rate_iqd?: number; is_active?: boolean }[];
    const dbDepartments = (departmentsRes.data || []) as { id: string; name: string; code?: string }[];

    // Strict Two-Date Payroll Cycle Filtering:
    // Finance Disbursal and Payment Archive filter & group strictly by `payroll_cycle`
    // (stamped on final Coordinator approval, backfilled for legacy rows) instead of `dateCompleted`.
    const activeCycleKey = formatPayrollCycleKey(settings.start_date, settings.end_date);
    const explicitKey =
      options.month && parsePayrollCycleKey(options.month)
        ? options.month.trim()
        : filterStartDate && filterEndDate
        ? formatPayrollCycleKey(filterStartDate, filterEndDate)
        : '';

    const isMatchingCycleOrMonth = (ts: any) => {
      // 1. If 'all' or no month filter, include all approved/paid requests
      if (!options.month || options.month === 'all') return true;

      const tsCycleKey = resolveEffectivePayrollCycleKey(ts);

      // 2. If 'active' cycle filter -> strictly match active payroll_cycle key
      if (options.month === 'active') {
        if (activeCycleKey && tsCycleKey) {
          return tsCycleKey === activeCycleKey;
        }
        if (settings.active_cycle_id && ts.billing_cycle_id) {
          return String(ts.billing_cycle_id) === String(settings.active_cycle_id);
        }
        return false;
      }

      // 3. If canonical cycle key ('YYYY-MM-DD_YYYY-MM-DD') or explicit start/end dates
      if (explicitKey && tsCycleKey) {
        return tsCycleKey === explicitKey;
      }

      // 4. If legacy calendar month filter ('YYYY-MM'), match against the settlement payroll_cycle's end month
      const targetMonth = options.month;
      const parsedCycle = parsePayrollCycleKey(tsCycleKey);
      if (parsedCycle) {
        return parsedCycle.endDate.slice(0, 7) === targetMonth;
      }
      return false;
    };

    const timesheets = rawTimesheets.filter(isMatchingCycleOrMonth);

    if (!error && timesheets) {
      if (timesheets.length === 0) {
        return {
          ...EMPTY_PAYROLL_DATA,
          cycleName: displayCycleName,
          activeCycleLabel,
          closingDate: filterEndDate || settings.end_date || '',
          settings,
        };
      }

      // Group timesheets by department and faculty member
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

        // Resilient By-Department Matching:
        // Match timesheet.department_id === dept.id, timesheet.department === dept.name/code,
        // or fall back to teacher.department / teacher.department_id
        let matchedDept = dbDepartments.find((d) => {
          if (ts.department_id && d.id === ts.department_id) return true;
          if (ts.department && (d.name.toLowerCase() === ts.department.toLowerCase() || (d.code && d.code.toLowerCase() === ts.department.toLowerCase()))) return true;
          if (teacher.department_id && d.id === teacher.department_id) return true;
          if (teacher.department?.id && d.id === teacher.department.id) return true;
          if (teacher.department?.name && d.name.toLowerCase() === teacher.department.name.toLowerCase()) return true;
          if (typeof teacher.department === 'string' && d.name.toLowerCase() === teacher.department.toLowerCase()) return true;
          if (Array.isArray(teacher.department) && teacher.department.some((dn: string) => dn && d.name.toLowerCase() === dn.toLowerCase())) return true;
          if (Array.isArray(teacher.departments) && teacher.departments.some((dn: string) => dn && d.name.toLowerCase() === dn.toLowerCase())) return true;
          if (Array.isArray(teacher.department_ids) && teacher.department_ids.includes(d.id)) return true;
          return false;
        });

        const deptId = matchedDept ? matchedDept.id : (ts.department_id || teacher.department_id || 'unassigned');
        const deptName = matchedDept ? matchedDept.name : (ts.department || teacher.department?.name || (typeof teacher.department === 'string' ? teacher.department : '') || 'General Academic Department');
        const hours = Number(ts.hours) || 0;
        
        // Dynamically pull the canonical hourly rate in IQD associated with staff title/role
        const matchedRate = dbRates.find(
          (r) =>
            r.title &&
            teacher.academic_title &&
            r.title.toLowerCase().trim() === teacher.academic_title.toLowerCase().trim()
        );
        let rate = 0;
        if (matchedRate && matchedRate.hourly_rate_iqd != null && Number(matchedRate.hourly_rate_iqd) > 0) {
          rate = Number(matchedRate.hourly_rate_iqd);
        } else if (matchedRate && Number(matchedRate.hourly_rate) > 1000) {
          rate = Number(matchedRate.hourly_rate);
        } else if (teacher.hourly_rate && Number(teacher.hourly_rate) > 1000) {
          rate = Number(teacher.hourly_rate);
        } else {
          rate = getRateIqdForTitle(teacher.academic_title || teacher.role, dbRates as any);
        }

        // Historical Rate Locking: Prefer immutable snapshot locked_rate_iqd if present
        let effectiveTsRate =
          ts.locked_rate_iqd != null && Number(ts.locked_rate_iqd) > 0
            ? Number(ts.locked_rate_iqd)
            : (ts as any).locked_hourly_rate != null && Number((ts as any).locked_hourly_rate) > 0
            ? Number((ts as any).locked_hourly_rate)
            : rate;

        if (effectiveTsRate > 0 && effectiveTsRate <= 1000) {
          effectiveTsRate = Math.round(effectiveTsRate * iqdPerUsd);
        }

        const isFT = teacher.employment_type === 'FULL_TIME';

        totalHours += hours;
        if (isFT) ftHours += hours;
        else ptHours += hours;

        const submitterName = ts.submitted_by?.name || (ts.submitted_by_id && ts.teacher?.id === ts.submitted_by_id ? ts.teacher.name : 'Head of Department');
        const approvedByName = 'Academic Coordinator';
        const deanApproverName = ts.dean_approver?.name || (ts.dean_approved_by ? 'Faculty Dean' : undefined);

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
        teacherRow.calculatedGross += hours * effectiveTsRate;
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
          createdAt: ts.created_at,
          approvedAt: ts.approved_at || ts.updated_at,
          submittedByName: submitterName,
          approvedByName,
          endorsedByDeanName: deanApproverName,
          deanApprovedAt: ts.dean_approved_at || null,
          lockedRateIQD: ts.locked_rate_iqd != null ? Number(ts.locked_rate_iqd) : null,
          lockedExchangeRate: ts.locked_exchange_rate != null ? Number(ts.locked_exchange_rate) : null,
          payrollCycle: tsCycleKey || null,
          isPriorCycleClass: priorInfo.isPriorCycle,
          priorCycleLabel: priorInfo.auditLabel || undefined,
        };
        teacherRow.timesheetEntries.push(breakdownEntry);

        // Keep earliest requested date
        if (ts.created_at && (!teacherRow.requestedAt || new Date(ts.created_at) < new Date(teacherRow.requestedAt))) {
          teacherRow.requestedAt = ts.created_at;
        }
        // Keep latest approved date
        const tsApproved = ts.approved_at || ts.updated_at;
        if (tsApproved && (!teacherRow.approvedAt || new Date(tsApproved) > new Date(teacherRow.approvedAt))) {
          teacherRow.approvedAt = tsApproved;
        }
        if (ts.status === 'PAID') {
          teacherRow.status = 'Paid';
        }
      }

      // Format department groups
      const departmentGroups: DepartmentPayrollGroup[] = [];
      let totalEligibleTeachers = 0;

      deptMap.forEach((dept) => {
        const rows = Array.from(dept.teacherRows.values());
        // Sort individual timesheet breakdown entries newest-first
        rows.forEach((r) => {
          r.timesheetEntries.sort((a, b) => {
            const timeA = new Date(a.createdAt || a.date).getTime();
            const timeB = new Date(b.createdAt || b.date).getTime();
            return timeB - timeA;
          });
        });

        // Sort faculty rows A -> Z by name to match the A4 Cash Disbursal Sign-Off Roster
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

      // Sort department groups A -> Z
      departmentGroups.sort((a, b) =>
        (a.name || '').localeCompare(b.name || '', undefined, {
          sensitivity: 'base',
          numeric: true,
        })
      );

      return {
        cycleName: displayCycleName,
        activeCycleLabel,
        closingDate: filterEndDate || settings.end_date || '',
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
        settings,
      };
    }
  } catch (err) {
    console.error('Error fetching live payroll disbursal summary:', err);
  }

  return {
    ...EMPTY_PAYROLL_DATA,
    cycleName: typeof optionsOrCycleName === 'string' ? optionsOrCycleName : 'Active Cycle: Sep 25 - Oct 25',
    activeCycleLabel: 'Active Cycle: Sep 25 - Oct 25',
  };
}

export async function getHistoricalPayrollCycles(status: 'PAID' | 'APPROVED' | 'ALL' = 'PAID'): Promise<HistoricalCycleOption[]> {
  try {
    const supabase = createClient();
    const settings = await getPayrollSettings();
    const activeCycleLabel = formatCycleDates(settings.start_date, settings.end_date);

    // Query dates, payroll_cycle & cycle IDs strictly restricted to approved/paid states
    let query = supabase
      .from('timesheets')
      .select('date, created_at, approved_at, status, billing_cycle_id, payroll_cycle, billing_cycle:billing_cycles(id, start_date, end_date)');
    if (status === 'PAID') {
      query = query.eq('status', 'PAID');
    } else if (status === 'APPROVED') {
      query = query.eq('status', 'APPROVED');
    } else {
      // In Finance & Payroll, 'ALL' must ONLY query APPROVED and PAID requests, never PENDING, REJECTED, or EXPIRED
      query = query.in('status', ['APPROVED', 'PAID']);
    }
    const { data: timesheets } = await query;

    const activeCycleKey = formatPayrollCycleKey(settings.start_date, settings.end_date);
    let activeCount = 0;
    const cycleMap = new Map<string, number>();
    let totalCount = 0;

    if (timesheets) {
      for (const t of timesheets) {
        totalCount++;
        const cycleKey = resolveEffectivePayrollCycleKey(t as any);
        if (cycleKey) {
          cycleMap.set(cycleKey, (cycleMap.get(cycleKey) || 0) + 1);
          if (activeCycleKey && cycleKey === activeCycleKey) {
            activeCount++;
          }
        }
      }
    }

    // Ensure active cycle appears in map even if 0 records so far
    if (activeCycleKey && !cycleMap.has(activeCycleKey)) {
      cycleMap.set(activeCycleKey, activeCount);
    }

    const options: HistoricalCycleOption[] = [];

    if (status === 'PAID') {
      options.push({
        label: 'All Archived Cycles',
        value: 'all',
        startDate: '',
        endDate: '',
        count: totalCount,
      });
      if (activeCycleKey) {
        options.push({
          label: `${activeCycleLabel} (Settled)`,
          value: 'active',
          startDate: settings.start_date,
          endDate: settings.end_date,
          count: activeCount,
        });
      }
    } else {
      options.push(
        {
          label: activeCycleLabel,
          value: 'active',
          startDate: settings.start_date,
          endDate: settings.end_date,
          count: activeCount,
        },
        {
          label: 'All Active Approved',
          value: 'all',
          startDate: '',
          endDate: '',
          count: totalCount,
        }
      );
    }

    // Add individual historical TIU cycles keyed by canonical payroll_cycle (newest first)
    const sortedCycleKeys = Array.from(cycleMap.keys()).sort().reverse();
    for (const key of sortedCycleKeys) {
      if (key === activeCycleKey) continue; // Already represented by 'active' option above
      const parsed = parsePayrollCycleKey(key);
      if (!parsed) continue;
      const endYear = parsed.endDate.slice(0, 4);
      options.push({
        label: `${parsed.rangeLabel}, ${endYear}`,
        value: key,
        startDate: parsed.startDate,
        endDate: parsed.endDate,
        count: cycleMap.get(key) || 0,
      });
    }

    return options;
  } catch (err) {
    console.error('Error fetching historical cycles:', err);
    return [
      {
        label: 'All Cycles',
        value: 'all',
        startDate: '',
        endDate: '',
        count: 0,
      },
      {
        label: 'October 2026',
        value: '2026-10',
        startDate: '2026-10-01',
        endDate: '2026-10-31',
        count: 0,
      },
    ];
  }
}

export function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '—';
    const month = d.toLocaleDateString('en-US', { month: 'short' });
    const day = d.getDate();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${month} ${day}, ${hours}:${minutes}`;
  } catch {
    return '—';
  }
}

export async function markTimesheetsPaid(
  timesheetIds: string[]
): Promise<{ success: boolean; error?: string }> {
  if (!timesheetIds || timesheetIds.length === 0) {
    return { success: true };
  }

  // 1. Try updating via /api/requests PATCH (server-side admin execution with audit log)
  try {
    const res = await fetch('/api/requests', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: timesheetIds,
        status: 'PAID',
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.success) {
        return { success: true };
      }
    } else {
      const errData = await res.json().catch(() => null);
      if (errData?.error) {
        console.warn('API /api/requests returned error, trying direct update fallback:', errData.error);
      }
    }
  } catch (apiErr) {
    console.warn('Network or API /api/requests error, trying direct Supabase update:', apiErr);
  }

  // 2. Direct Supabase client update fallback
  try {
    const supabase = createClient();
    const { error: updateError } = await supabase
      .from('timesheets')
      .update({
        status: 'PAID',
        updated_at: new Date().toISOString(),
      })
      .in('id', timesheetIds);

    if (updateError) {
      const errorMsg = updateError.message || updateError.details || JSON.stringify(updateError);
      console.error('Error marking timesheets as PAID in Supabase:', errorMsg, updateError);
      return { success: false, error: errorMsg };
    }

    return { success: true };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('Exception marking timesheets as PAID:', errorMsg);
    return { success: false, error: errorMsg };
  }
}

export function exportPayrollToCSV(
  departments: DepartmentPayrollGroup[],
  currency: 'USD' | 'IQD' = 'USD',
  exchangeRate: number = 152000,
  roundingStepOrFilename: number | string = 250,
  maybeFilename = 'TIU_Payroll_Cash_Disbursal.csv'
) {
  let roundingStep = 250;
  let filename = maybeFilename;
  if (typeof roundingStepOrFilename === 'string') {
    filename = roundingStepOrFilename;
  } else if (typeof roundingStepOrFilename === 'number') {
    roundingStep = roundingStepOrFilename;
  }

  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const isUsd = currency === 'USD';

  const headers = [
    'FACULTY BENEFICIARY',
    'EMAIL',
    'DEPARTMENT',
    'SUBMITTED BY (HOD)',
    'APPROVED BY (COORDINATOR)',
    'CONTRACT TYPE',
    isUsd ? 'APPROVED RATE (USD/HR)' : 'APPROVED RATE (IQD/HR)',
    'BILLED HOURS (HRS)',
    isUsd ? 'CALCULATED GROSS (USD)' : 'CALCULATED GROSS (IQD)',
    ...(isUsd ? ['SPLIT CASH DISBURSAL ($100 BILLS + IQD)'] : []),
    'TOTAL SESSIONS',
    'PRIOR CYCLE AUDIT',
    'STATUS',
  ];

  const rows: string[] = [];

  for (const dept of departments) {
    for (const row of dept.rows) {
      const displayRate = isUsd
        ? (iqdPerUsd > 0 ? (row.approvedRate / iqdPerUsd).toFixed(2) : '0.00')
        : Math.round(row.approvedRate).toString();
      const displayGross = isUsd
        ? (iqdPerUsd > 0 ? (row.calculatedGross / iqdPerUsd).toFixed(2) : '0.00')
        : Math.round(row.calculatedGross).toString();

      const split = isUsd
        ? formatSplitCashPayout(row.calculatedGross, 'USD', exchangeRate, roundingStep)
        : null;

      const rowValues = [
        `"${row.name}"`,
        `"${row.email}"`,
        `"${dept.name}"`,
        `"${row.submittedByName || 'Head of Department'}"`,
        `"${row.approvedByName || 'Academic Coordinator'}"`,
        `"${row.contractType}"`,
        `"${displayRate}"`,
        `"${row.billedHours.toFixed(1)}"`,
        `"${displayGross}"`,
        ...(isUsd ? [`"${split?.formattedDisplay || ''}"`] : []),
        `"${row.timesheetEntries?.length || row.timesheetIds.length}"`,
        `"${row.priorCycleLabels && row.priorCycleLabels.length > 0 ? row.priorCycleLabels.join('; ') : ''}"`,
        `"${row.status}"`,
      ];

      rows.push(rowValues.join(','));
    }
  }

  const csvContent = [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
