import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';
import { ensureActiveCycleAndExpirePending } from '@/lib/services/serverBillingCycleService';
import { resolveCanonicalHourlyRateIqd } from '@/lib/services/rateService';
import { formatSplitCashPayout, getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import {
  formatPayrollCycleKey,
  getPriorCycleClassInfo,
  parsePayrollCycleKey,
  resolveEffectivePayrollCycleKey,
} from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function csvCell(val: unknown): string {
  const s = String(val ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

interface RawExportTeacher {
  id: string;
  name: string;
  email: string;
  department_id?: string | null;
  department_ids?: string[] | null;
  department?: { id?: string | null; name?: string | null } | string | null;
  employment_type?: string | null;
  academic_title?: string | null;
  role?: string | null;
  hourly_rate?: number | null;
}

interface RawExportTimesheet {
  id: string;
  date: string;
  hours: number | string | null;
  status: string;
  department_id?: string | null;
  department?: string | null;
  submitted_by_id?: string | null;
  billing_cycle_id?: string | null;
  payroll_cycle?: string | null;
  locked_rate_iqd?: number | string | null;
  locked_hourly_rate?: number | string | null;
  billing_cycle?: {
    id: string;
    cycle_name?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    status?: string | null;
  } | null;
  teacher?: RawExportTeacher | null;
  submitted_by?: { id?: string; name?: string | null } | null;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    if (!hasEffectivePermission(session, 'can_export_csv')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Export Payroll to CSV permission (can_export_csv) is required.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const { searchParams } = new URL(req.url);
    const rawStatusParam = (searchParams.get('status') || 'APPROVED').trim().toUpperCase();
    const monthParam = (searchParams.get('month') || 'active').trim();
    const currencyParam = searchParams.get('currency')?.trim().toUpperCase();

    const ALLOWED_FINANCE_STATUSES = ['APPROVED', 'PAID'];
    let safeStatus: string[] = [];
    if (rawStatusParam === 'ALL') {
      safeStatus = ['APPROVED', 'PAID'];
    } else {
      safeStatus = rawStatusParam
        .split(',')
        .map((s) => s.trim())
        .filter((s) => ALLOWED_FINANCE_STATUSES.includes(s));
    }
    if (safeStatus.length === 0) {
      safeStatus = ['APPROVED'];
    }

    const admin = createAdminClient();
    const synced = await ensureActiveCycleAndExpirePending(admin);
    const activeCycleKey = formatPayrollCycleKey(
      synced.settings.start_date,
      synced.settings.end_date
    );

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
          '*, billing_cycle:billing_cycles(id, cycle_name, start_date, end_date, status), teacher:users!timesheets_teacher_id_fkey(*, department:departments(*)), submitted_by:users!timesheets_submitted_by_id_fkey(id, name, email, role, academic_title)'
        )
        .in('status', safeStatus)
        .order('created_at', { ascending: false })
        .order('date', { ascending: false }),
      admin.from('academic_rates').select('title, hourly_rate, hourly_rate_iqd, is_active'),
      admin.from('departments').select('id, name, code, faculty_id'),
      admin.from('faculties').select('id, dean_user_id'),
      admin
        .from('system_settings')
        .select('base_currency, exchange_rate, iqd_cash_rounding_step')
        .eq('id', 1)
        .maybeSingle(),
      admin
        .from('users')
        .select('id, department_id, department_ids, managed_department_ids')
        .eq('id', session.user.id)
        .maybeSingle(),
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
    const currency: 'USD' | 'IQD' =
      currencyParam === 'USD' || currencyParam === 'IQD'
        ? currencyParam
        : sysRaw?.base_currency === 'USD'
        ? 'USD'
        : 'IQD';
    const roundingStep = Number(sysRaw?.iqd_cash_rounding_step || 250);
    const iqdPerUsd = getIqdPerUsd(rawExchangeRate);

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

    const resolveDeptForTimesheet = (ts: RawExportTimesheet) => {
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
        if (teacher?.department && typeof teacher.department === 'object') {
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
        if (Array.isArray(teacher?.department_ids) && teacher.department_ids.includes(d.id)) {
          return true;
        }
        return false;
      });

      const teacherDeptObjName =
        teacher?.department && typeof teacher.department === 'object'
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

    const parsedOptionCycle = monthParam ? parsePayrollCycleKey(monthParam) : null;
    const explicitKey = parsedOptionCycle ? parsedOptionCycle.key : '';

    const typedTimesheetsRaw = (timesheetsRaw || []) as unknown as RawExportTimesheet[];

    const filteredTimesheets = typedTimesheetsRaw.filter((ts) => {
      if (!ts.teacher) return false;
      if (!canViewAllDepartments) {
        if (allowedDeptIds.size === 0) return false;
        const { deptId } = resolveDeptForTimesheet(ts);
        if (!allowedDeptIds.has(deptId)) return false;
      }

      if (!monthParam || monthParam === 'all') return true;
      const tsCycleKey = resolveEffectivePayrollCycleKey(ts);

      if (monthParam === 'active') {
        if (activeCycleKey && tsCycleKey) {
          return tsCycleKey === activeCycleKey;
        }
        if (synced.settings.active_cycle_id && ts.billing_cycle_id) {
          return String(ts.billing_cycle_id) === String(synced.settings.active_cycle_id);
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

    interface CsvTeacherAgg {
      name: string;
      email: string;
      deptName: string;
      submittedByName: string;
      approvedByName: string;
      contractType: string;
      approvedRate: number;
      billedHours: number;
      calculatedGross: number;
      sessionsCount: number;
      priorCycleLabels: string[];
      status: string;
    }

    const deptAggMap = new Map<string, { name: string; rows: Map<string, CsvTeacherAgg> }>();

    for (const ts of filteredTimesheets) {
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

      if (!deptAggMap.has(deptId)) {
        deptAggMap.set(deptId, { name: deptName, rows: new Map() });
      }
      const deptGroup = deptAggMap.get(deptId)!;
      if (!deptGroup.rows.has(teacher.id)) {
        deptGroup.rows.set(teacher.id, {
          name: teacher.name,
          email: teacher.email,
          deptName,
          submittedByName:
            ts.submitted_by?.name ||
            (ts.submitted_by_id && ts.teacher?.id === ts.submitted_by_id
              ? ts.teacher.name
              : 'Head of Department'),
          approvedByName: 'Academic Coordinator',
          contractType: teacher.employment_type === 'FULL_TIME' ? 'Full-Time' : 'Part-Time',
          approvedRate: effectiveTsRate,
          billedHours: 0,
          calculatedGross: 0,
          sessionsCount: 0,
          priorCycleLabels: [],
          status: ts.status === 'PAID' ? 'Paid' : 'Approved',
        });
      }

      const agg = deptGroup.rows.get(teacher.id)!;
      agg.billedHours += hours;
      agg.calculatedGross += Math.round(hours * effectiveTsRate);
      agg.approvedRate = effectiveTsRate;
      agg.sessionsCount += 1;
      if (ts.status === 'PAID') agg.status = 'Paid';

      const tsCycleKey = resolveEffectivePayrollCycleKey(ts);
      const priorInfo = getPriorCycleClassInfo(ts.date, tsCycleKey);
      if (priorInfo.isPriorCycle && priorInfo.auditLabel) {
        if (!agg.priorCycleLabels.includes(priorInfo.auditLabel)) {
          agg.priorCycleLabels.push(priorInfo.auditLabel);
        }
      }
    }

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

    const sortedDepts = Array.from(deptAggMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
    );

    const csvRows: string[] = [];
    for (const dept of sortedDepts) {
      const sortedRows = Array.from(dept.rows.values()).sort((a, b) =>
        (a.name || '').localeCompare(b.name || '', undefined, {
          sensitivity: 'base',
          numeric: true,
        })
      );
      for (const row of sortedRows) {
        const displayRate = isUsd
          ? iqdPerUsd > 0
            ? roundUsd(row.approvedRate / iqdPerUsd).toFixed(2)
            : '0.00'
          : Math.round(row.approvedRate).toString();
        const displayGross = isUsd
          ? iqdPerUsd > 0
            ? roundUsd(row.calculatedGross / iqdPerUsd).toFixed(2)
            : '0.00'
          : Math.round(row.calculatedGross).toString();
        const split = isUsd
          ? formatSplitCashPayout(row.calculatedGross, 'USD', rawExchangeRate, roundingStep)
          : null;

        const rowValues = [
          csvCell(row.name),
          csvCell(row.email),
          csvCell(dept.name),
          csvCell(row.submittedByName),
          csvCell(row.approvedByName),
          csvCell(row.contractType),
          csvCell(displayRate),
          csvCell(row.billedHours.toFixed(1)),
          csvCell(displayGross),
          ...(isUsd ? [csvCell(split?.formattedDisplay || '')] : []),
          csvCell(row.sessionsCount),
          csvCell(row.priorCycleLabels.length > 0 ? row.priorCycleLabels.join('; ') : ''),
          csvCell(row.status),
        ];
        csvRows.push(rowValues.join(','));
      }
    }

    const csvContent = [headers.join(','), ...csvRows].join('\r\n');
    const filename =
      safeStatus.length === 1 && safeStatus[0] === 'PAID'
        ? `TIU_Payment_Archive_${monthParam || 'all'}.csv`
        : 'TIU_Payroll_Cash_Disbursal.csv';

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        ...NO_CACHE_HEADERS,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
