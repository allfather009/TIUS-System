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
    const displayCycleName = options.overrideCycleName || activeCycleLabel;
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
    } else if (options.month && options.month !== 'all' && options.month !== 'active') {
      const [yearStr, monthStr] = options.month.split('-');
      const year = parseInt(yearStr, 10);
      const monthIdx = parseInt(monthStr, 10) - 1;
      const lastDay = new Date(year, monthIdx + 1, 0).getDate();
      filterStartDate = `${options.month}-01`;
      filterEndDate = `${options.month}-${String(lastDay).padStart(2, '0')}`;
    }

    // Build Supabase query strictly gated to coordinator-approved / paid requests.
    // We fetch timesheets, academic rates, and registered departments concurrently.
    const [timesheetsRes, academicRatesRes, departmentsRes] = await Promise.all([
      supabase
        .from('timesheets')
        .select('*, teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, academic_title), dean_approver:users!timesheets_dean_approved_by_fkey(id, name, email, role, academic_title)')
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

    // Resilient Date / Cycle Filtering:
    // Approved requests tied to a billing_cycle_id remain strictly bound to their originating cycle
    // and can never shift cycles based on a later approval timestamp.
    const isMatchingCycleOrMonth = (ts: any) => {
      // 1. If 'all' or no month filter, include all approved/paid requests
      if (!options.month || options.month === 'all') return true;

      // 2. If 'active' cycle filter
      if (options.month === 'active') {
        if (settings.active_cycle_id && ts.billing_cycle_id) {
          return String(ts.billing_cycle_id) === String(settings.active_cycle_id);
        }
        if (!settings.start_date || !settings.end_date) return true;
        const startMs = new Date(settings.start_date).getTime();
        const endMs = new Date(settings.end_date).getTime();
        const bufferMs = 14 * 60 * 60 * 1000; // 14-hour buffer to comfortably span UTC vs GMT+3 boundaries
        const datesToCheck = [ts.date, ts.created_at].filter(Boolean);
        return datesToCheck.some((dStr) => {
          const t = new Date(dStr).getTime();
          return !isNaN(t) && t >= startMs - bufferMs && t <= endMs + bufferMs;
        });
      }

      // 3. If explicit start/end dates specified
      if (filterStartDate && filterEndDate) {
        const startMs = new Date(filterStartDate).getTime();
        const endMs = new Date(filterEndDate).getTime();
        const bufferMs = 14 * 60 * 60 * 1000;
        const datesToCheck = [ts.date, ts.created_at].filter(Boolean);
        return datesToCheck.some((dStr) => {
          const t = new Date(dStr).getTime();
          return !isNaN(t) && t >= startMs - bufferMs && t <= endMs + bufferMs;
        });
      }

      // 4. If month is a specific calendar month, e.g. '2026-11'
      const targetMonth = options.month;
      const datesToCheck = [ts.date, ts.created_at].filter(Boolean);
      return datesToCheck.some((dStr) => {
        const d = new Date(dStr);
        if (isNaN(d.getTime())) return false;
        const utcMonth = d.toISOString().slice(0, 7);
        if (utcMonth === targetMonth) return true;
        try {
          const baghdadDate = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
          if (baghdadDate.slice(0, 7) === targetMonth) return true;
        } catch {}
        return false;
      });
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

    // Query dates & cycle IDs of timesheets strictly restricted to approved/paid states
    let query = supabase.from('timesheets').select('date, created_at, approved_at, billing_cycle_id');
    if (status === 'PAID') {
      query = query.eq('status', 'PAID');
    } else if (status === 'APPROVED') {
      query = query.eq('status', 'APPROVED');
    } else {
      // In Finance & Payroll, 'ALL' must ONLY query APPROVED and PAID requests, never PENDING, REJECTED, or EXPIRED
      query = query.in('status', ['APPROVED', 'PAID']);
    }
    const { data: timesheets } = await query;

    const startMs = settings.start_date ? new Date(settings.start_date).getTime() : 0;
    const endMs = settings.end_date ? new Date(settings.end_date).getTime() : 0;
    const bufferMs = 14 * 60 * 60 * 1000;

    let activeCount = 0;
    const monthMap = new Map<string, number>();
    let totalCount = 0;

    if (timesheets) {
      for (const t of timesheets) {
        totalCount++;

        // Check if belongs to active cycle strictly via billing_cycle_id first
        let inActive = false;
        if (settings.active_cycle_id && t.billing_cycle_id) {
          inActive = String(t.billing_cycle_id) === String(settings.active_cycle_id);
        } else {
          const dates = [t.date, t.created_at].filter(Boolean);
          inActive = Boolean(
            startMs &&
              endMs &&
              dates.some((dStr) => {
                const ms = new Date(dStr).getTime();
                return !isNaN(ms) && ms >= startMs - bufferMs && ms <= endMs + bufferMs;
              })
          );
        }
        if (inActive) activeCount++;

        // Add to month map with Iraq/local timezone awareness
        const primaryDate = t.date || t.created_at || t.approved_at;
        if (primaryDate) {
          const d = new Date(primaryDate);
          if (!isNaN(d.getTime())) {
            let key = d.toISOString().slice(0, 7);
            try {
              const bgDate = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
              if (bgDate && bgDate.length >= 7) key = bgDate.slice(0, 7);
            } catch {}
            monthMap.set(key, (monthMap.get(key) || 0) + 1);
          }
        }
      }
    }

    // Include the current/active month from payroll settings if not already present
    if (settings.end_date) {
      const activeKey = settings.end_date.slice(0, 7);
      if (!monthMap.has(activeKey)) {
        monthMap.set(activeKey, activeCount);
      }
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
      if (activeCount > 0 || settings.start_date) {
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

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];

    const sortedKeys = Array.from(monthMap.keys()).sort().reverse();

    for (const key of sortedKeys) {
      const [yearStr, monthStr] = key.split('-');
      const year = parseInt(yearStr, 10);
      const monthIdx = parseInt(monthStr, 10) - 1;
      const label = `${monthNames[monthIdx] || monthStr} ${year}`;
      const lastDay = new Date(year, monthIdx + 1, 0).getDate();
      options.push({
        label,
        value: key,
        startDate: `${key}-01`,
        endDate: `${key}-${String(lastDay).padStart(2, '0')}`,
        count: monthMap.get(key) || 0,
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
