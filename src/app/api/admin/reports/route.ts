import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';
import { resolveCanonicalHourlyRateIqd } from '@/lib/services/rateService';
import { getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import {
  formatPayrollCycleKey,
  formatTIUCycleDateRange,
  getActiveTIUPayrollCycle,
  getPreviousTIUPayrollCycle,
  getUniversityWeekBounds,
  MONTH_SHORT_NAMES,
  normalizeToBaghdadDateOnly,
  parsePayrollCycleKey,
  resolveEffectivePayrollCycleKey,
} from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface PeriodWeekBucket {
  weekIndex: number;
  weekNumber: string;
  startDate: string;
  endDate: string;
  workingEndDate: string;
  dateRangeLabel: string;
}

interface CalendarWeekEntry {
  startDate: string;
  endDate: string;
  dateRangeLabel: string;
  approvedHours: number;
  theoHours: number;
  pracHours: number;
  weeklyCap: number;
  excessHours: number;
  isOverCap: boolean;
  regularHours: number;
  isPriorCycleCarryover: boolean;
  courses: Array<{
    code: string;
    name?: string;
    activity?: string;
    hours: number;
    date: string;
    sessionType?: string;
    isSpecial?: boolean;
  }>;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function parseSessionHours(
  sessionType: string | null | undefined,
  totalHours: number
): { theoretical: number; practical: number } {
  if (!sessionType) return { theoretical: totalHours, practical: 0 };
  const str = String(sessionType);
  const theoMatch = str.match(/Theor(?:etical)?.*?([0-9]+(?:\.[0-9]+)?)\s*h/i);
  const pracMatch = str.match(/Pract(?:ical)?.*?([0-9]+(?:\.[0-9]+)?)\s*h/i);

  let theo = theoMatch ? parseFloat(theoMatch[1]) : 0;
  let prac = pracMatch ? parseFloat(pracMatch[1]) : 0;

  if (theo === 0 && prac === 0) {
    if (/pract|lab/i.test(str)) {
      prac = totalHours;
    } else {
      theo = totalHours;
    }
  }

  return { theoretical: Math.max(0, theo), practical: Math.max(0, prac) };
}

function getSunday(d: Date | string): Date {
  const dt = typeof d === 'string' ? new Date(d) : new Date(d.getTime());
  const day = dt.getDay(); // 0 = Sunday ... 6 = Saturday
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - day, 12, 0, 0);
}

function formatDateISO(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatRangeLabel(sun: Date, sat: Date): string {
  const sunM = MONTH_SHORT_NAMES[sun.getMonth()] || sun.toLocaleDateString('en-US', { month: 'short' });
  const satM = MONTH_SHORT_NAMES[sat.getMonth()] || sat.toLocaleDateString('en-US', { month: 'short' });
  if (sunM === satM) {
    return `${sunM} ${sun.getDate()} – ${sat.getDate()}`;
  }
  return `${sunM} ${sun.getDate()} – ${satM} ${sat.getDate()}`;
}

function computeCycleWeeks(cycleStart: string, cycleEnd: string): PeriodWeekBucket[] {
  const [sy, sm, sd] = cycleStart.split('-').map(Number);
  const [ey, em, ed] = cycleEnd.split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return [];

  const startDt = new Date(sy, sm - 1, sd, 12, 0, 0);
  const endDt = new Date(ey, em - 1, ed, 12, 0, 0);

  const firstSunday = getSunday(startDt);
  const lastSunday = getSunday(endDt);

  const weeks: PeriodWeekBucket[] = [];
  let curSunday = new Date(firstSunday);
  let idx = 1;
  while (curSunday <= lastSunday && idx <= 6) {
    const curSaturday = new Date(curSunday.getTime() + 6 * 86400000);
    const curThu = new Date(curSunday.getTime() + 4 * 86400000);
    weeks.push({
      weekIndex: idx,
      weekNumber: `W${idx}`,
      startDate: formatDateISO(curSunday),
      endDate: formatDateISO(curSaturday),
      workingEndDate: formatDateISO(curThu),
      dateRangeLabel: formatRangeLabel(curSunday, curSaturday),
    });
    idx++;
    curSunday = new Date(curSunday.getTime() + 7 * 86400000);
  }
  return weeks;
}

function formatMonthYearFromEndDate(endDateStr: string): string {
  const parts = endDateStr.split('-').map(Number);
  if (parts.length !== 3) return endDateStr;
  const [y, m] = parts;
  const monthName = MONTH_SHORT_NAMES[(m || 1) - 1] || '';
  return monthName ? `${monthName} ${y}` : endDateStr;
}

/**
 * Reconciles legacy/inconsistent user academic_title strings against the canonical
 * `academic_rates` directory so rank names and hourly rates stay consistent with
 * `/admin/rates` and `/finance`.
 */
function resolveCanonicalAcademicRank(
  user: any,
  ratesRaw: any[],
  rawExchangeRate: number
): { title: string; hourlyRateIQD: number } {
  const activeRates = (ratesRaw || []).filter((r) => r && r.title && r.is_active !== false);
  const allRates = (ratesRaw || []).filter((r) => r && r.title);
  const pool = activeRates.length > 0 ? activeRates : allRates;

  const rateValueOf = (tier: any) =>
    resolveCanonicalHourlyRateIqd({ academic_title: tier.title }, [tier], rawExchangeRate);

  const rawTitle = String(user?.academic_title || '').trim();
  const normalized = rawTitle.toLowerCase();

  // 1. Exact case-insensitive match in academic_rates
  if (normalized) {
    const exactActive = activeRates.find((r) => String(r.title).toLowerCase().trim() === normalized);
    const exactAny = exactActive || allRates.find((r) => String(r.title).toLowerCase().trim() === normalized);
    if (exactAny) {
      return {
        title: String(exactAny.title).trim(),
        hourlyRateIQD: rateValueOf(exactAny),
      };
    }
  }

  // 2. Semantic alias matching to canonical academic_rates tiers
  const findByPredicate = (pred: (lower: string) => boolean) =>
    pool.find((r) => pred(String(r.title).toLowerCase().trim())) ||
    allRates.find((r) => pred(String(r.title).toLowerCase().trim()));

  if (normalized) {
    if (
      normalized.includes('research assistant') ||
      normalized.includes('teaching assistant') ||
      normalized.includes('demonstrator') ||
      normalized.includes('lab lead')
    ) {
      const tier = findByPredicate(
        (t) => t.includes('teaching assistant') || t.includes('lab lead')
      );
      if (tier) return { title: String(tier.title).trim(), hourlyRateIQD: rateValueOf(tier) };
    }

    if (normalized.includes('assistant professor')) {
      const tier = findByPredicate((t) => t.includes('assistant professor'));
      if (tier) return { title: String(tier.title).trim(), hourlyRateIQD: rateValueOf(tier) };
    }

    if (normalized.includes('associate professor') || normalized === 'dr' || normalized === 'dr.' || normalized.includes('doctor')) {
      const tier = findByPredicate((t) => t.includes('associate professor') || t.includes('doctor'));
      if (tier) return { title: String(tier.title).trim(), hourlyRateIQD: rateValueOf(tier) };
    }

    if (normalized.includes('professor') && !normalized.includes('assistant') && !normalized.includes('associate')) {
      const tier = findByPredicate(
        (t) => t.includes('professor') && !t.includes('assistant') && !t.includes('associate')
      );
      if (tier) return { title: String(tier.title).trim(), hourlyRateIQD: rateValueOf(tier) };
    }

    if (normalized.includes('assistant lecturer')) {
      const tier = findByPredicate((t) => t.includes('assistant lecturer'));
      if (tier) return { title: String(tier.title).trim(), hourlyRateIQD: rateValueOf(tier) };
    }

    if (normalized.includes('clinical')) {
      const tier = findByPredicate((t) => t.includes('clinical'));
      if (tier) return { title: String(tier.title).trim(), hourlyRateIQD: rateValueOf(tier) };
    }

    if (normalized.includes('lecturer') && !normalized.includes('assistant') && !normalized.includes('clinical')) {
      const tier = findByPredicate(
        (t) => t.includes('lecturer') && !t.includes('assistant') && !t.includes('clinical')
      );
      if (tier) return { title: String(tier.title).trim(), hourlyRateIQD: rateValueOf(tier) };
    }
  }

  // 3. Fallback: match by canonical IQD rate from rateService.ts (avoids leaking admin job titles like "Head of Department")
  const fallbackRateIQD = resolveCanonicalHourlyRateIqd(user, ratesRaw || [], rawExchangeRate);
  const byRate = pool.find((r) => rateValueOf(r) === fallbackRateIQD);
  if (byRate) {
    return { title: String(byRate.title).trim(), hourlyRateIQD: rateValueOf(byRate) };
  }

  const lecturerTier = findByPredicate(
    (t) => t === 'lecturer' || (t.includes('lecturer') && !t.includes('assistant') && !t.includes('clinical'))
  );
  if (lecturerTier) {
    return { title: String(lecturerTier.title).trim(), hourlyRateIQD: rateValueOf(lecturerTier) };
  }

  return {
    title: 'Lecturer',
    hourlyRateIQD: fallbackRateIQD,
  };
}

type CanonicalReportStatus = 'PAID' | 'APPROVED' | 'PENDING' | 'REJECTED' | 'EXCLUDED';

/**
 * Classifies timesheet statuses into the 4 active/pipeline buckets.
 * Excludes legacy EXPIRED, ARCHIVED, or unrecognized/obsolete statuses so
 * Paid + Approved (Unpaid) + Pending Review + Rejected ALWAYS equals Total Claims 1-to-1.
 */
function classifyReportStatus(rawStatus: unknown): CanonicalReportStatus {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (s === 'PAID') return 'PAID';
  if (s === 'APPROVED' || s === 'APPROVED_BY_COORDINATOR' || s === 'APPROVED_BY_HOD') {
    return 'APPROVED';
  }
  if (s.startsWith('REJECTED')) return 'REJECTED';
  if (
    s === 'PENDING' ||
    s === 'PENDING_DEAN' ||
    s === 'PENDING_COORDINATOR' ||
    s === 'PENDING_HOD_APPROVAL'
  ) {
    return 'PENDING';
  }
  return 'EXCLUDED';
}

function matchesSingleCycle(
  t: any,
  targetCycleKey: string,
  targetStart: string,
  targetEnd: string,
  isTargetActiveCycle: boolean
): boolean {
  const tDate = normalizeToBaghdadDateOnly(t.date || t.created_at) || '';
  const classified = classifyReportStatus(t.status);
  const isSettled = classified === 'APPROVED' || classified === 'PAID';
  const effectiveCycleKey = resolveEffectivePayrollCycleKey(t);

  if (isSettled) {
    return Boolean(targetCycleKey && effectiveCycleKey === targetCycleKey);
  }

  // Non-settled active pipeline claims (PENDING / REJECTED)
  if (t.payroll_cycle && parsePayrollCycleKey(t.payroll_cycle)) {
    return t.payroll_cycle.trim() === targetCycleKey;
  }
  if (isTargetActiveCycle && effectiveCycleKey === targetCycleKey) {
    return true;
  }
  return Boolean(tDate && tDate >= targetStart && tDate <= targetEnd);
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const caller = session.user;

    const isSuperAdmin = caller.roles.includes('SUPER_ADMIN');
    const isAllowed = hasEffectivePermission(session, 'can_export_payroll');

    if (!isAllowed) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Reports & Analytics permission (can_export_payroll) is required.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const isGlobalViewer =
      isSuperAdmin || hasEffectivePermission(session, 'can_view_all_departments');

    const searchParams = request.nextUrl.searchParams;
    const periodParamRaw = (searchParams.get('period') || 'all').toLowerCase().trim();
    const cycleParamRaw = (searchParams.get('cycle') || '').trim();
    const facultyParam = (searchParams.get('faculty') || 'all').trim();
    const departmentParam = (searchParams.get('department') || 'all').trim();
    const rankParam = (searchParams.get('rank') || 'all').trim();
    const searchQuery = (searchParams.get('search') || '').trim().toLowerCase();

    const supabaseAdmin = createAdminClient();

    // 1. Fetch live datasets concurrently
    const [
      { data: timesheetsRaw, error: tsErr },
      { data: usersRaw, error: usersErr },
      { data: ratesRaw, error: ratesErr },
      { data: departmentsRaw },
      { data: facultiesRaw },
      { data: coursesRaw },
      { data: stagesRaw },
      { data: settingsRaw },
      { data: payrollRaw },
    ] = await Promise.all([
      supabaseAdmin
        .from('timesheets')
        .select('*, billing_cycle:billing_cycles(id, cycle_name, status, start_date, end_date)')
        .order('date', { ascending: false }),
      supabaseAdmin.from('users').select('*'),
      supabaseAdmin.from('academic_rates').select('*'),
      supabaseAdmin.from('departments').select('*'),
      supabaseAdmin.from('faculties').select('*'),
      supabaseAdmin.from('courses').select('*'),
      supabaseAdmin.from('stages').select('*'),
      supabaseAdmin.from('system_settings').select('*').limit(1),
      supabaseAdmin.from('payroll_settings').select('*').limit(1),
    ]);

    if (tsErr) console.error('[Reports API] Timesheets error:', tsErr);
    if (usersErr) console.error('[Reports API] Users error:', usersErr);
    if (ratesErr) console.error('[Reports API] Rates error:', ratesErr);

    const settingsObj = Array.isArray(settingsRaw) ? settingsRaw[0] : settingsRaw;
    const rawExchangeRate = Number(settingsObj?.exchange_rate || 152000);
    const baseCurrency = String(settingsObj?.base_currency || 'IQD').toUpperCase();
    const iqdPerUsd = getIqdPerUsd(rawExchangeRate);
    const iqdPer100Usd = rawExchangeRate >= 5000 ? rawExchangeRate : iqdPerUsd * 100;

    const payrollObj = Array.isArray(payrollRaw) ? payrollRaw[0] : payrollRaw;
    const activeCycleDefault = getActiveTIUPayrollCycle(new Date());
    let cycleStart = payrollObj?.start_date || activeCycleDefault.startDate;
    let cycleEnd = payrollObj?.end_date || activeCycleDefault.endDate;
    let cycleName = payrollObj?.cycle_name || activeCycleDefault.label;

    if (payrollObj?.auto_lock) {
      cycleStart = activeCycleDefault.startDate;
      cycleEnd = activeCycleDefault.endDate;
      cycleName = activeCycleDefault.label;
    }

    const cleanCycleStart = normalizeToBaghdadDateOnly(cycleStart) || activeCycleDefault.startDate;
    const cleanCycleEnd = normalizeToBaghdadDateOnly(cycleEnd) || activeCycleDefault.endDate;
    const activeCycleKey = formatPayrollCycleKey(cleanCycleStart, cleanCycleEnd);
    const activeCycleRangeLabel = formatTIUCycleDateRange(cleanCycleStart, cleanCycleEnd);

    const prevCycle = getPreviousTIUPayrollCycle(cleanCycleStart);
    const prevCycleKey = formatPayrollCycleKey(prevCycle.startDate, prevCycle.endDate);

    // Resolve effective period mode & target cycle window
    const parsedExplicitCycle = cycleParamRaw ? parsePayrollCycleKey(cycleParamRaw) : null;
    let effectivePeriod: 'active_cycle' | 'previous_month' | 'custom_cycle' | 'all' = 'all';
    let selectedCycleKey: string | null = null;
    let selectedCycleStart: string | null = null;
    let selectedCycleEnd: string | null = null;
    let selectedCycleLabel = 'All Historical Academic Records (Cumulative)';

    if (parsedExplicitCycle) {
      selectedCycleKey = parsedExplicitCycle.key;
      selectedCycleStart = parsedExplicitCycle.startDate;
      selectedCycleEnd = parsedExplicitCycle.endDate;
      if (parsedExplicitCycle.key === activeCycleKey) {
        effectivePeriod = 'active_cycle';
        selectedCycleLabel = `Active Cycle: ${activeCycleRangeLabel}`;
      } else if (parsedExplicitCycle.key === prevCycleKey) {
        effectivePeriod = 'previous_month';
        selectedCycleLabel = `Previous Cycle: ${parsedExplicitCycle.rangeLabel}`;
      } else {
        effectivePeriod = 'custom_cycle';
        selectedCycleLabel = `Cycle: ${parsedExplicitCycle.rangeLabel}`;
      }
    } else if (periodParamRaw === 'active_cycle') {
      effectivePeriod = 'active_cycle';
      selectedCycleKey = activeCycleKey;
      selectedCycleStart = cleanCycleStart;
      selectedCycleEnd = cleanCycleEnd;
      selectedCycleLabel = `Active Cycle: ${activeCycleRangeLabel}`;
    } else if (periodParamRaw === 'previous_month' || periodParamRaw === 'previous_cycle') {
      effectivePeriod = 'previous_month';
      selectedCycleKey = prevCycleKey;
      selectedCycleStart = prevCycle.startDate;
      selectedCycleEnd = prevCycle.endDate;
      selectedCycleLabel = `Previous Cycle: ${prevCycle.rangeLabel}`;
    } else {
      effectivePeriod = 'all';
    }

    // 2. Build canonical lookup maps
    const userMap = new Map<string, any>();
    (usersRaw || []).forEach((u) => {
      const canonicalRank = resolveCanonicalAcademicRank(u, ratesRaw || [], rawExchangeRate);
      const userHourlyRateIQD = resolveCanonicalHourlyRateIqd(u, ratesRaw || [], rawExchangeRate);
      const resolvedRateUSD = iqdPerUsd > 0 ? roundUsd(userHourlyRateIQD / iqdPerUsd) : 0;

      userMap.set(u.id, {
        ...u,
        rateUSD: resolvedRateUSD,
        rateIQD: userHourlyRateIQD,
        academicTitleResolved: canonicalRank.title,
        canonicalRankRateIQD: canonicalRank.hourlyRateIQD,
      });
    });

    const facultyMap = new Map<string, string>((facultiesRaw || []).map((f) => [f.id, f.name]));
    const deptMap = new Map<string, any>(
      (departmentsRaw || []).map((d) => [
        d.id,
        {
          ...d,
          facultyId: d.faculty_id || '',
          facultyName: facultyMap.get(d.faculty_id) || 'Faculty of Engineering',
        },
      ])
    );
    const deptByName = new Map<string, any>(
      (departmentsRaw || []).map((d) => [
        String(d.name || '').toLowerCase().trim(),
        {
          ...d,
          facultyId: d.faculty_id || '',
          facultyName: facultyMap.get(d.faculty_id) || 'Faculty of Engineering',
        },
      ])
    );

    const stageMap = new Map<string, string>(
      (stagesRaw || []).map((s) => {
        const nameLower = String(s.name || '').toLowerCase();
        const label = nameLower.startsWith('stage') ? `Stage ${s.level || ''}` : `${s.name} ${s.level || ''}`.trim();
        return [s.id, label || `Stage ${s.level || 1}`];
      })
    );

    const courseMap = new Map<string, any>();
    (coursesRaw || []).forEach((c) => {
      const code = String(c.code || c.course_code || '').toUpperCase().trim();
      if (code) {
        courseMap.set(code, {
          code,
          name: c.name || c.course_name || code,
          department: c.department || '',
          stage: stageMap.get(c.stage_id) || 'Stage 1',
        });
      }
    });

    // 3. Department Scoping when !can_view_all_departments (for ALL non-SUPER_ADMIN roles, fail closed)
    const isScopedToDept = !isGlobalViewer;
    const allowedDeptIds = new Set<string>();

    if (isScopedToDept) {
      const hasHodRole = caller.roles.includes('HOD');
      const hasDeanRole = caller.roles.includes('DEAN');

      if (hasHodRole) {
        for (const dId of caller.managed_department_ids) {
          if (dId) allowedDeptIds.add(dId);
        }
      }
      if (hasDeanRole) {
        const deanFacultyIds = new Set<string>(
          [
            caller.managed_faculty_id,
            ...(facultiesRaw || [])
              .filter((f) => f.dean_user_id === caller.id)
              .map((f) => f.id),
          ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        );
        for (const d of departmentsRaw || []) {
          if (d.faculty_id && deanFacultyIds.has(d.faculty_id)) {
            allowedDeptIds.add(d.id);
          }
        }
      }
      if (!hasHodRole && !hasDeanRole) {
        const callerRow = (usersRaw || []).find((u) => u.id === caller.id);
        const callerDeptIds = Array.isArray(callerRow?.department_ids)
          ? callerRow.department_ids
          : [];
        for (const dId of [
          caller.department_id,
          ...callerDeptIds,
          ...caller.managed_department_ids,
        ]) {
          if (typeof dId === 'string' && dId.trim().length > 0) {
            allowedDeptIds.add(dId.trim());
          }
        }
      }
    }

    if (isScopedToDept && departmentParam && departmentParam.toLowerCase() !== 'all') {
      const matchesAllowedDept = (departmentsRaw || []).some(
        (d) =>
          allowedDeptIds.has(d.id) &&
          (d.id === departmentParam ||
            String(d.name || '').toLowerCase().trim() === departmentParam.toLowerCase())
      );
      if (!matchesAllowedDept) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Requested department is outside your authorized scope.',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    const NON_ACADEMIC_NAMES = new Set([
      'Human Resources Unit',
      'Dean of Student',
      'Administrative Management Unit',
      'Presidency Offices',
      'Rectorate',
      'Information Technology Services',
    ]);

    const availableDepartments = (departmentsRaw || [])
      .filter((d) => !isScopedToDept || allowedDeptIds.has(d.id))
      .map((d) => {
        const facName = facultyMap.get(d.faculty_id) || 'Faculty of Engineering';
        const isAcademic = facName !== 'Administrative Affairs' && !NON_ACADEMIC_NAMES.has(d.name);
        return {
          id: d.id,
          name: d.name,
          code: d.code,
          facultyId: d.faculty_id || '',
          facultyName: facName,
          isAcademic,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const deptCountByFaculty = new Map<string, number>();
    for (const d of availableDepartments) {
      if (d.facultyId) {
        deptCountByFaculty.set(d.facultyId, (deptCountByFaculty.get(d.facultyId) || 0) + 1);
      }
    }

    const availableFaculties = (facultiesRaw || [])
      .filter((f) => deptCountByFaculty.has(f.id))
      .map((f) => ({
        id: f.id,
        name: f.name,
        departmentCount: deptCountByFaculty.get(f.id) || 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Helper: resolve enriched context for any timesheet row
    const resolveRowMeta = (t: any) => {
      const teacher = userMap.get(t.teacher_id);
      let targetDept = null;
      if (t.department_id && deptMap.has(t.department_id)) {
        targetDept = deptMap.get(t.department_id);
      } else if (t.department && deptByName.has(String(t.department).toLowerCase().trim())) {
        targetDept = deptByName.get(String(t.department).toLowerCase().trim());
      } else if (teacher?.department_id && deptMap.has(teacher.department_id)) {
        targetDept = deptMap.get(teacher.department_id);
      } else {
        const teacherDeptStr = Array.isArray(teacher?.department) ? teacher.department[0] : teacher?.department;
        if (teacherDeptStr && deptByName.has(String(teacherDeptStr).toLowerCase().trim())) {
          targetDept = deptByName.get(String(teacherDeptStr).toLowerCase().trim());
        }
      }

      const deptId = targetDept?.id || t.department_id || 'general';
      const deptName = targetDept?.name || t.department || 'General Academic';
      const facultyId = targetDept?.facultyId || targetDept?.faculty_id || '';
      const facultyName = targetDept?.facultyName || 'Faculty of Engineering';
      const rankTitle = teacher?.academicTitleResolved || 'Lecturer';

      return { teacher, deptId, deptName, facultyId, facultyName, rankTitle };
    };

    // Helper: filter predicate with optional toggles for drill-down context panels
    const matchesFilters = (
      t: any,
      meta: ReturnType<typeof resolveRowMeta>,
      opts: {
        applyPeriod: boolean;
        applyFaculty: boolean;
        applyDepartment: boolean;
        applyRank: boolean;
        applySearch: boolean;
        overrideCycle?: { key: string; startDate: string; endDate: string; isActive: boolean } | null;
      }
    ): boolean => {
      // A. Always enforce department scoping when !can_view_all_departments
      if (isScopedToDept && !allowedDeptIds.has(meta.deptId)) {
        return false;
      }

      // B. Faculty filter
      if (opts.applyFaculty && facultyParam.toLowerCase() !== 'all') {
        const fLower = facultyParam.toLowerCase();
        const matchesFacId = meta.facultyId === facultyParam;
        const matchesFacName = meta.facultyName.toLowerCase() === fLower;
        if (!matchesFacId && !matchesFacName) return false;
      }

      // C. Department filter
      if (opts.applyDepartment && departmentParam.toLowerCase() !== 'all') {
        const dLower = departmentParam.toLowerCase();
        const matchesId = meta.deptId === departmentParam;
        const matchesName = meta.deptName.toLowerCase() === dLower;
        if (!matchesId && !matchesName) return false;
      }

      // D. Rank drill-down filter
      if (opts.applyRank && rankParam.toLowerCase() !== 'all') {
        if (meta.rankTitle.toLowerCase() !== rankParam.toLowerCase()) return false;
      }

      // E. Period / Cycle filter
      if (opts.overrideCycle) {
        if (
          !matchesSingleCycle(
            t,
            opts.overrideCycle.key,
            opts.overrideCycle.startDate,
            opts.overrideCycle.endDate,
            opts.overrideCycle.isActive
          )
        ) {
          return false;
        }
      } else if (opts.applyPeriod && effectivePeriod !== 'all' && selectedCycleKey && selectedCycleStart && selectedCycleEnd) {
        if (
          !matchesSingleCycle(
            t,
            selectedCycleKey,
            selectedCycleStart,
            selectedCycleEnd,
            selectedCycleKey === activeCycleKey
          )
        ) {
          return false;
        }
      }

      // F. Search query filter
      if (opts.applySearch && searchQuery) {
        const teacherName = (meta.teacher?.name || '').toLowerCase();
        const teacherEmail = (meta.teacher?.email || '').toLowerCase();
        const courseCode = (t.course_code || '').toLowerCase();
        const courseActivity = (t.course_activity || '').toLowerCase();
        const departmentStr = meta.deptName.toLowerCase();
        const facultyStr = meta.facultyName.toLowerCase();
        const rankStr = meta.rankTitle.toLowerCase();

        const match =
          teacherName.includes(searchQuery) ||
          teacherEmail.includes(searchQuery) ||
          courseCode.includes(searchQuery) ||
          courseActivity.includes(searchQuery) ||
          departmentStr.includes(searchQuery) ||
          facultyStr.includes(searchQuery) ||
          rankStr.includes(searchQuery);

        if (!match) return false;
      }

      return true;
    };

    // Pre-resolve metadata strictly for valid pipeline timesheets (exclude legacy EXPIRED / ARCHIVED / obsolete rows)
    const enrichedTimesheets = (timesheetsRaw || [])
      .filter((t) => classifyReportStatus(t.status) !== 'EXCLUDED')
      .map((t) => ({
        t,
        meta: resolveRowMeta(t),
      }));

    // 4. Build Available Cycles catalog (scoped to HoD permissions)
    const cycleCatalogMap = new Map<
      string,
      {
        key: string;
        startDate: string;
        endDate: string;
        rangeLabel: string;
        monthLabel: string;
        label: string;
        isActive: boolean;
        isPrevious: boolean;
        isSealed: boolean;
        weeksCount: number;
        claimCount: number;
        approvedHours: number;
        totalCostIQD: number;
        paidCount: number;
      }
    >();

    const ensureCycleCatalogEntry = (key: string) => {
      const parsed = parsePayrollCycleKey(key);
      if (!parsed) return null;
      if (!cycleCatalogMap.has(parsed.key)) {
        const isActive = parsed.key === activeCycleKey;
        const isPrevious = parsed.key === prevCycleKey;
        const weeks = computeCycleWeeks(parsed.startDate, parsed.endDate);
        cycleCatalogMap.set(parsed.key, {
          key: parsed.key,
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          rangeLabel: parsed.rangeLabel,
          monthLabel: formatMonthYearFromEndDate(parsed.endDate),
          label: isActive
            ? `Active: ${parsed.rangeLabel}`
            : parsed.rangeLabel,
          isActive,
          isPrevious,
          isSealed: !isActive && parsed.endDate < cleanCycleStart,
          weeksCount: weeks.length,
          claimCount: 0,
          approvedHours: 0,
          totalCostIQD: 0,
          paidCount: 0,
        });
      }
      return cycleCatalogMap.get(parsed.key)!;
    };

    ensureCycleCatalogEntry(activeCycleKey);
    ensureCycleCatalogEntry(prevCycleKey);

    for (const { t, meta } of enrichedTimesheets) {
      if (isScopedToDept && !allowedDeptIds.has(meta.deptId)) continue;
      const effKey = resolveEffectivePayrollCycleKey(t);
      if (!effKey) continue;
      const entry = ensureCycleCatalogEntry(effKey);
      if (!entry) continue;

      const s = String(t.status || '').toUpperCase();
      entry.claimCount++;
      if (s === 'PAID') entry.paidCount++;
      if (s === 'APPROVED' || s === 'PAID') {
        const hrs = Number(t.hours || 0);
        const rateIQD = resolveCanonicalHourlyRateIqd(
          meta.teacher,
          ratesRaw || [],
          rawExchangeRate,
          t.locked_rate_iqd
        );
        entry.approvedHours = round1(entry.approvedHours + hrs);
        entry.totalCostIQD += Math.round(hrs * rateIQD);
      }
    }

    const availableCycles = Array.from(cycleCatalogMap.values())
      .map((c) => ({
        ...c,
        isSealed: !c.isActive && (c.paidCount > 0 || c.endDate < cleanCycleStart),
      }))
      .sort((a, b) => b.startDate.localeCompare(a.startDate));

    // 5. Filter primary dataset (all active filters)
    const filteredEntries = enrichedTimesheets.filter(({ t, meta }) =>
      matchesFilters(t, meta, {
        applyPeriod: true,
        applyFaculty: true,
        applyDepartment: true,
        applyRank: true,
        applySearch: true,
      })
    );

    // Compute cycle weeks when viewing a single cycle (supports W1–W4 and W1–W5!)
    const isSingleCycleMode =
      effectivePeriod !== 'all' && Boolean(selectedCycleStart && selectedCycleEnd);
    const periodWeeks: PeriodWeekBucket[] =
      isSingleCycleMode && selectedCycleStart && selectedCycleEnd
        ? computeCycleWeeks(selectedCycleStart, selectedCycleEnd)
        : [];

    // 6. Core aggregation helper (used for primary view and cycle comparison)
    const aggregateEntries = (
      entries: typeof enrichedTimesheets,
      cycleWindow: { startDate: string; endDate: string; weeks: PeriodWeekBucket[] } | null
    ) => {
      let totalApprovedHours = 0;
      let theoreticalHours = 0;
      let practicalHours = 0;
      let totalCostIQD = 0;
      let totalCostUSD = 0;
      let paidCostIQD = 0;
      let unpaidApprovedCostIQD = 0;
      let pendingCostIQD = 0;
      let rejectedCostIQD = 0;
      let pendingHours = 0;
      let rejectedHours = 0;
      let paidHours = 0;
      let unpaidApprovedHours = 0;

      const statusCounts = { pending: 0, approved: 0, rejected: 0, paid: 0, total: 0 };

      const deptAggs = new Map<string, any>();
      const rankAggs = new Map<string, any>();
      const teacherAggs = new Map<string, any>();
      const courseAggs = new Map<string, any>();

      // Track per-(deptId, teacherId, calendarWeekStart) approved hours so dept overCapCount matches calendar-week math
      const deptTeacherWeekHours = new Map<string, { deptId: string; cap: number; hours: number }>();

      // Pre-seed canonical ranks from academic_rates
      (ratesRaw || []).forEach((r) => {
        if (!r?.title) return;
        const rateIQD = resolveCanonicalHourlyRateIqd({ academic_title: r.title }, [r], rawExchangeRate);
        const rateUSD = iqdPerUsd > 0 ? roundUsd(rateIQD / iqdPerUsd) : 0;
        rankAggs.set(String(r.title).trim(), {
          academicTitle: String(r.title).trim(),
          canonicalRateIQD: rateIQD,
          hourlyRateIQD: rateIQD,
          hourlyRateUSD: rateUSD,
          settledRatesSet: new Set<number>(),
          teacherSet: new Set<string>(),
          totalHours: 0,
          totalCostIQD: 0,
          totalCostUSD: 0,
          sharePercent: 0,
        });
      });

      for (const { t, meta } of entries) {
        const { teacher, deptId, deptName, facultyId, facultyName, rankTitle } = meta;
        const classified = classifyReportStatus(t.status);
        if (classified === 'EXCLUDED') continue;

        statusCounts.total++;
        const isPaid = classified === 'PAID';
        const isApprovedUnpaid = classified === 'APPROVED';
        const isApprovedOrPaid = isPaid || isApprovedUnpaid;
        const isRejected = classified === 'REJECTED';
        const isPending = classified === 'PENDING';

        if (isPaid) statusCounts.paid++;
        else if (isApprovedUnpaid) statusCounts.approved++;
        else if (isRejected) statusCounts.rejected++;
        else statusCounts.pending++;

        const hours = Number(t.hours || 0);
        const { theoretical, practical } = parseSessionHours(t.session_type, hours);
        const rateIQD = resolveCanonicalHourlyRateIqd(
          teacher,
          ratesRaw || [],
          rawExchangeRate,
          t.locked_rate_iqd
        );
        const lockedExRaw =
          t.locked_exchange_rate != null && Number(t.locked_exchange_rate) > 0
            ? Number(t.locked_exchange_rate)
            : null;
        const effectiveIqdPerUsd = lockedExRaw ? getIqdPerUsd(lockedExRaw) : iqdPerUsd;
        const claimValueIQD = Math.round(hours * rateIQD);
        const costIQD = isApprovedOrPaid ? claimValueIQD : 0;
        const costUSD =
          isApprovedOrPaid && effectiveIqdPerUsd > 0 ? roundUsd(costIQD / effectiveIqdPerUsd) : 0;

        if (isApprovedOrPaid) {
          totalApprovedHours += hours;
          theoreticalHours += theoretical;
          practicalHours += practical;
          totalCostIQD += costIQD;
          totalCostUSD += costUSD;
          if (isPaid) {
            paidCostIQD += costIQD;
            paidHours += hours;
          } else {
            unpaidApprovedCostIQD += costIQD;
            unpaidApprovedHours += hours;
          }
        } else if (isPending) {
          pendingCostIQD += claimValueIQD;
          pendingHours += hours;
        } else if (isRejected) {
          rejectedCostIQD += claimValueIQD;
          rejectedHours += hours;
        }

        // Department aggregation
        if (!deptAggs.has(deptId)) {
          deptAggs.set(deptId, {
            departmentId: deptId,
            departmentName: deptName,
            facultyId,
            facultyName,
            claimsCount: 0,
            teacherSet: new Set<string>(),
            theoreticalHours: 0,
            practicalHours: 0,
            totalHours: 0,
            overCapCount: 0,
            totalCostIQD: 0,
            totalCostUSD: 0,
            budgetSharePercent: 0,
          });
        }
        const dData = deptAggs.get(deptId);
        dData.claimsCount++;
        if (t.teacher_id) dData.teacherSet.add(t.teacher_id);
        if (isApprovedOrPaid) {
          dData.totalHours += hours;
          dData.theoreticalHours += theoretical;
          dData.practicalHours += practical;
          dData.totalCostIQD += costIQD;
          dData.totalCostUSD += costUSD;
        }

        // Academic Rank aggregation (tracks actual settled rates alongside canonical tier rate)
        let rankData = rankAggs.get(rankTitle);
        if (!rankData) {
          const canonicalRankRate = teacher?.canonicalRankRateIQD || rateIQD;
          rankData = {
            academicTitle: rankTitle,
            canonicalRateIQD: canonicalRankRate,
            hourlyRateIQD: canonicalRankRate,
            hourlyRateUSD: iqdPerUsd > 0 ? roundUsd(canonicalRankRate / iqdPerUsd) : 0,
            settledRatesSet: new Set<number>(),
            teacherSet: new Set<string>(),
            totalHours: 0,
            totalCostIQD: 0,
            totalCostUSD: 0,
            sharePercent: 0,
          };
          rankAggs.set(rankTitle, rankData);
        }
        if (t.teacher_id) rankData.teacherSet.add(t.teacher_id);
        if (isApprovedOrPaid) {
          rankData.totalHours += hours;
          rankData.totalCostIQD += costIQD;
          if (hours > 0) rankData.settledRatesSet.add(rateIQD);
        }

        // Course metadata lookup
        const rawCode = (t.course_code || '').toUpperCase().trim();
        const cMeta = courseMap.get(rawCode);
        const courseCode = rawCode || (t.course_activity ? t.course_activity.split(':')[0].trim() : 'OTHER');
        const courseName = cMeta?.name || (t.course_activity ? t.course_activity.split('•')[0].trim() : courseCode);
        const courseDept = cMeta?.department || deptName;
        const courseStage = cMeta?.stage || 'Stage 1';

        // Teacher aggregation
        const teacherId = t.teacher_id || 'unknown';
        const teacherCap = teacher?.max_weekly_hours != null ? Number(teacher.max_weekly_hours) : 8.0;
        if (!teacherAggs.has(teacherId)) {
          const canonicalTeacherRate = teacher?.rateIQD || rateIQD;
          teacherAggs.set(teacherId, {
            id: teacherId,
            name: teacher?.name || 'Unknown Teacher',
            email: teacher?.email || 'N/A',
            department: deptName,
            facultyName,
            academicTitle: rankTitle,
            canonicalHourlyRateIQD: canonicalTeacherRate,
            hourlyRateIQD: canonicalTeacherRate,
            settledRatesSet: new Set<number>(),
            maxWeeklyHours: teacherCap,
            approvedHours: 0,
            priorCycleCarryoverHours: 0,
            rejectedCount: 0,
            overCapCount: 0,
            totalEarnedIQD: 0,
            calendarWeekMap: new Map<string, CalendarWeekEntry>(),
            weeklyBreakdown: (cycleWindow?.weeks || []).map((pw) => ({
              weekIndex: pw.weekIndex,
              weekNumber: pw.weekNumber,
              startDate: pw.startDate,
              endDate: pw.endDate,
              dateRangeLabel: pw.dateRangeLabel,
              approvedHours: 0,
              theoHours: 0,
              pracHours: 0,
              weeklyCap: teacherCap,
              excessHours: 0,
              isOverCap: false,
              regularHours: 0,
              courses: [] as CalendarWeekEntry['courses'],
            })),
          });
        }

        const tData = teacherAggs.get(teacherId);
        if (isRejected) tData.rejectedCount++;
        if (isApprovedOrPaid) {
          tData.approvedHours += hours;
          tData.totalEarnedIQD += costIQD;
          if (hours > 0) tData.settledRatesSet.add(rateIQD);

          const tDate = normalizeToBaghdadDateOnly(t.date || t.created_at) || '';
          const courseEntry = {
            code: courseCode,
            name: courseName,
            activity: t.course_activity || '',
            hours,
            date: tDate,
            sessionType: t.session_type || '',
            isSpecial: Boolean(t.is_special_condition),
          };

          // Always bucket strictly by actual calendar week of dateCompleted (Sunday..Saturday)
          if (tDate) {
            const calWeek = getUniversityWeekBounds(tDate);
            const calKey = calWeek.startDate;
            const isPriorCarryover = Boolean(cycleWindow && tDate < cycleWindow.startDate);
            if (isPriorCarryover) {
              tData.priorCycleCarryoverHours += hours;
            }

            let cw = tData.calendarWeekMap.get(calKey);
            if (!cw) {
              cw = {
                startDate: calWeek.startDate,
                endDate: calWeek.endDate,
                dateRangeLabel: calWeek.dateRangeLabel,
                approvedHours: 0,
                theoHours: 0,
                pracHours: 0,
                weeklyCap: teacherCap,
                excessHours: 0,
                isOverCap: false,
                regularHours: 0,
                isPriorCycleCarryover: isPriorCarryover,
                courses: [],
              };
              tData.calendarWeekMap.set(calKey, cw);
            }
            cw.approvedHours += hours;
            cw.theoHours += theoretical;
            cw.pracHours += practical;
            cw.courses.push(courseEntry);

            // Track per-(dept, teacher, calendarWeek) hours for dept overCapCount
            const dtwKey = `${deptId}::${teacherId}::${calKey}`;
            const dtw = deptTeacherWeekHours.get(dtwKey);
            if (dtw) {
              dtw.hours += hours;
            } else {
              deptTeacherWeekHours.set(dtwKey, { deptId, cap: teacherCap, hours });
            }

            // Also populate single-cycle W1..W5 bucket if dateCompleted falls within that cycle week
            if (cycleWindow) {
              const targetWeek = tData.weeklyBreakdown.find(
                (w: any) => tDate >= w.startDate && tDate <= w.endDate
              );
              if (targetWeek) {
                targetWeek.approvedHours += hours;
                targetWeek.theoHours += theoretical;
                targetWeek.pracHours += practical;
                targetWeek.courses.push(courseEntry);
              }
            }
          }
        }

        // Course aggregation
        if (!courseAggs.has(courseCode)) {
          courseAggs.set(courseCode, {
            courseCode,
            courseName,
            department: courseDept,
            stage: courseStage,
            sessionsCount: 0,
            theoreticalHours: 0,
            practicalHours: 0,
            totalHours: 0,
            totalCostIQD: 0,
          });
        }
        const cData = courseAggs.get(courseCode);
        cData.sessionsCount++;
        if (isApprovedOrPaid) {
          cData.totalHours += hours;
          cData.theoreticalHours += theoretical;
          cData.practicalHours += practical;
          cData.totalCostIQD += costIQD;
        }
      }

      // Compute dept overCapCount strictly from distinct calendar-week breaches
      deptTeacherWeekHours.forEach((entry) => {
        if (round1(entry.hours) > entry.cap) {
          const dData = deptAggs.get(entry.deptId);
          if (dData) dData.overCapCount++;
        }
      });

      const byDepartment = Array.from(deptAggs.values())
        .map((d) => ({
          ...d,
          theoreticalHours: round1(d.theoreticalHours),
          practicalHours: round1(d.practicalHours),
          totalHours: round1(d.totalHours),
          totalCostUSD: iqdPerUsd > 0 ? roundUsd(d.totalCostIQD / iqdPerUsd) : 0,
          teacherCount: d.teacherSet.size,
          teacherSet: undefined,
          budgetSharePercent:
            totalCostIQD > 0 ? Math.round((d.totalCostIQD / totalCostIQD) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.totalCostIQD - a.totalCostIQD);

      const byAcademicRank = Array.from(rankAggs.values())
        .map((r) => {
          const effectiveRateIQD =
            r.totalHours > 0
              ? Math.round(r.totalCostIQD / r.totalHours)
              : r.canonicalRateIQD;
          const hasMixedRates = r.settledRatesSet.size > 1;
          const isSnapshottedRate =
            r.totalHours > 0 &&
            !hasMixedRates &&
            effectiveRateIQD !== r.canonicalRateIQD;

          return {
            academicTitle: r.academicTitle,
            hourlyRateIQD: effectiveRateIQD,
            canonicalRateIQD: r.canonicalRateIQD,
            hasMixedRates,
            isSnapshottedRate,
            hourlyRateUSD: iqdPerUsd > 0 ? roundUsd(effectiveRateIQD / iqdPerUsd) : r.hourlyRateUSD,
            teacherCount: r.teacherSet.size,
            totalHours: round1(r.totalHours),
            totalCostIQD: r.totalCostIQD,
            totalCostUSD: iqdPerUsd > 0 ? roundUsd(r.totalCostIQD / iqdPerUsd) : 0,
            sharePercent:
              totalCostIQD > 0 ? Math.round((r.totalCostIQD / totalCostIQD) * 1000) / 10 : 0,
          };
        })
        .sort((a, b) => b.totalCostIQD - a.totalCostIQD);

      let totalOverCapWeeks = 0;
      let totalOverCapHoursAll = 0;
      let overCapTeachersCount = 0;

      const byTeacher = Array.from(teacherAggs.values())
        .map((t) => {
          // Finalize distinct calendar weeks (strictly per calendar week, NEVER cross-month merged)
          let teacherOverCapHours = 0;
          let teacherOverCapWeeks = 0;
          let peakWeeklyHours = 0;
          let peakWeekLabel = '';

          const calendarWeeks: CalendarWeekEntry[] = Array.from(
            (t.calendarWeekMap as Map<string, CalendarWeekEntry>).values()
          )
            .sort((a, b) => a.startDate.localeCompare(b.startDate))
            .map((cw) => {
              const approved = round1(cw.approvedHours);
              const theo = round1(cw.theoHours);
              const prac = round1(cw.pracHours);
              const cap = cw.weeklyCap;
              const isOver = approved > cap;
              const excess = isOver ? round1(approved - cap) : 0;
              const regular = isOver ? cap : approved;

              if (approved > peakWeeklyHours) {
                peakWeeklyHours = approved;
                peakWeekLabel = cw.dateRangeLabel;
              }
              if (isOver) {
                teacherOverCapHours += excess;
                teacherOverCapWeeks++;
              }

              return {
                ...cw,
                approvedHours: approved,
                theoHours: theo,
                pracHours: prac,
                excessHours: excess,
                isOverCap: isOver,
                regularHours: regular,
              };
            });

          // Finalize single-cycle W1..W5 buckets
          const finalizedWeeks = (t.weeklyBreakdown || []).map((w: any) => {
            const approved = round1(w.approvedHours);
            const theo = round1(w.theoHours);
            const prac = round1(w.pracHours);
            const cap = w.weeklyCap;
            const isOver = approved > cap;
            const excess = isOver ? round1(approved - cap) : 0;
            const regular = isOver ? cap : approved;

            return {
              ...w,
              approvedHours: approved,
              theoHours: theo,
              pracHours: prac,
              weeklyCap: cap,
              excessHours: excess,
              isOverCap: isOver,
              regularHours: regular,
            };
          });

          totalOverCapWeeks += teacherOverCapWeeks;
          totalOverCapHoursAll += teacherOverCapHours;
          if (teacherOverCapWeeks > 0) overCapTeachersCount++;

          const effectiveHourlyRateIQD =
            t.approvedHours > 0
              ? Math.round(t.totalEarnedIQD / t.approvedHours)
              : t.canonicalHourlyRateIQD;
          const hasMixedRates = t.settledRatesSet.size > 1;
          const isSnapshottedRate =
            t.approvedHours > 0 &&
            !hasMixedRates &&
            effectiveHourlyRateIQD !== t.canonicalHourlyRateIQD;

          return {
            id: t.id,
            name: t.name,
            email: t.email,
            department: t.department,
            facultyName: t.facultyName,
            academicTitle: t.academicTitle,
            hourlyRateIQD: effectiveHourlyRateIQD,
            canonicalHourlyRateIQD: t.canonicalHourlyRateIQD,
            hasMixedRates,
            isSnapshottedRate,
            maxWeeklyHours: t.maxWeeklyHours,
            approvedHours: round1(t.approvedHours),
            priorCycleCarryoverHours: round1(t.priorCycleCarryoverHours),
            rejectedCount: t.rejectedCount,
            overCapCount: teacherOverCapWeeks,
            totalEarnedIQD: t.totalEarnedIQD,
            totalEarnedUSD: iqdPerUsd > 0 ? roundUsd(t.totalEarnedIQD / iqdPerUsd) : 0,
            totalOverCapHours: round1(teacherOverCapHours),
            overCapWeeksCount: teacherOverCapWeeks,
            peakWeeklyHours: round1(peakWeeklyHours),
            peakWeekLabel,
            activeWeeksCount: calendarWeeks.length,
            calendarWeeks,
            weeklyBreakdown: finalizedWeeks,
          };
        })
        .sort((a, b) => b.totalEarnedIQD - a.totalEarnedIQD);

      const byCourse = Array.from(courseAggs.values())
        .map((c) => ({
          ...c,
          theoreticalHours: round1(c.theoreticalHours),
          practicalHours: round1(c.practicalHours),
          totalHours: round1(c.totalHours),
          totalCostUSD: iqdPerUsd > 0 ? roundUsd(c.totalCostIQD / iqdPerUsd) : 0,
        }))
        .sort((a, b) => b.totalCostIQD - a.totalCostIQD);

      const reviewedTotal = statusCounts.approved + statusCounts.paid + statusCounts.rejected;
      const approvalRatePercent =
        reviewedTotal > 0
          ? Math.round(((statusCounts.approved + statusCounts.paid) / reviewedTotal) * 1000) / 10
          : 100;

      const topDept =
        byDepartment.find((d) => d.totalHours > 0 || d.totalCostIQD > 0) || byDepartment[0] || null;
      const topDepartment = topDept
        ? {
            name: topDept.departmentName,
            facultyName: topDept.facultyName,
            totalCostIQD: topDept.totalCostIQD,
            hoursSharePercent:
              totalApprovedHours > 0
                ? Math.round((topDept.totalHours / totalApprovedHours) * 1000) / 10
                : 0,
          }
        : {
            name: 'N/A',
            facultyName: '',
            totalCostIQD: 0,
            hoursSharePercent: 0,
          };

      return {
        kpis: {
          totalApprovedHours: round1(totalApprovedHours),
          theoreticalHours: round1(theoreticalHours),
          practicalHours: round1(practicalHours),
          totalCostIQD,
          totalCostUSD: iqdPerUsd > 0 ? roundUsd(totalCostIQD / iqdPerUsd) : 0,
          paidCostIQD,
          unpaidApprovedCostIQD,
          paidCostUSD: iqdPerUsd > 0 ? roundUsd(paidCostIQD / iqdPerUsd) : 0,
          unpaidApprovedCostUSD: iqdPerUsd > 0 ? roundUsd(unpaidApprovedCostIQD / iqdPerUsd) : 0,
          exchangeRatePerUSD: iqdPerUsd,
          exchangeRateRaw: iqdPer100Usd,
          iqdPerUsd,
          iqdPer100Usd,
          baseCurrency,
          statusCounts,
          pipeline: {
            paid: {
              count: statusCounts.paid,
              hours: round1(paidHours),
              costIQD: paidCostIQD,
            },
            approvedUnpaid: {
              count: statusCounts.approved,
              hours: round1(unpaidApprovedHours),
              costIQD: unpaidApprovedCostIQD,
            },
            pending: {
              count: statusCounts.pending,
              hours: round1(pendingHours),
              costIQD: pendingCostIQD,
            },
            rejected: {
              count: statusCounts.rejected,
              hours: round1(rejectedHours),
              costIQD: rejectedCostIQD,
            },
          },
          overCapCount: totalOverCapWeeks,
          overCapTeachersCount,
          totalOverCapHours: round1(totalOverCapHoursAll),
          approvalRatePercent,
          topDepartment,
        },
        breakdowns: {
          byDepartment,
          byAcademicRank,
          byTeacher,
          byCourse,
        },
      };
    };

    const primaryAgg = aggregateEntries(
      filteredEntries,
      isSingleCycleMode && selectedCycleStart && selectedCycleEnd
        ? { startDate: selectedCycleStart, endDate: selectedCycleEnd, weeks: periodWeeks }
        : null
    );

    // 7. Compute panel drill-down lists (unfiltered along their own dimension so user can see/switch ranks & depts cleanly)
    const panelDeptAgg =
      departmentParam.toLowerCase() !== 'all'
        ? aggregateEntries(
            enrichedTimesheets.filter(({ t, meta }) =>
              matchesFilters(t, meta, {
                applyPeriod: true,
                applyFaculty: true,
                applyDepartment: false,
                applyRank: true,
                applySearch: true,
              })
            ),
            null
          ).breakdowns.byDepartment
        : primaryAgg.breakdowns.byDepartment;

    const panelRankAgg =
      rankParam.toLowerCase() !== 'all'
        ? aggregateEntries(
            enrichedTimesheets.filter(({ t, meta }) =>
              matchesFilters(t, meta, {
                applyPeriod: true,
                applyFaculty: true,
                applyDepartment: true,
                applyRank: false,
                applySearch: true,
              })
            ),
            null
          ).breakdowns.byAcademicRank
        : primaryAgg.breakdowns.byAcademicRank;

    // 8. Cycle-over-Cycle Deltas (when viewing a single billing cycle)
    let cycleComparison: {
      hasPriorData: boolean;
      prevCycleKey: string | null;
      prevCycleLabel: string | null;
      prevApprovedHours: number;
      prevTotalCostIQD: number;
      prevApprovalRatePercent: number;
      prevOverCapCount: number;
      hoursDelta: number;
      hoursDeltaPercent: number | null;
      costDeltaIQD: number;
      costDeltaPercent: number | null;
      approvalRateDelta: number | null;
      overCapDelta: number;
    } = {
      hasPriorData: false,
      prevCycleKey: null,
      prevCycleLabel: null,
      prevApprovedHours: 0,
      prevTotalCostIQD: 0,
      prevApprovalRatePercent: 0,
      prevOverCapCount: 0,
      hoursDelta: 0,
      hoursDeltaPercent: null,
      costDeltaIQD: 0,
      costDeltaPercent: null,
      approvalRateDelta: null,
      overCapDelta: 0,
    };

    if (isSingleCycleMode && selectedCycleStart) {
      const priorCycle = getPreviousTIUPayrollCycle(selectedCycleStart);
      const priorKey = formatPayrollCycleKey(priorCycle.startDate, priorCycle.endDate);
      const priorEntries = enrichedTimesheets.filter(({ t, meta }) =>
        matchesFilters(t, meta, {
          applyPeriod: false,
          applyFaculty: true,
          applyDepartment: true,
          applyRank: true,
          applySearch: true,
          overrideCycle: {
            key: priorKey,
            startDate: priorCycle.startDate,
            endDate: priorCycle.endDate,
            isActive: priorKey === activeCycleKey,
          },
        })
      );

      if (priorEntries.length > 0) {
        const priorAgg = aggregateEntries(priorEntries, null);
        const pKpi = priorAgg.kpis;
        const cKpi = primaryAgg.kpis;
        const hasMeaningfulPrior =
          pKpi.totalApprovedHours > 0 || pKpi.totalCostIQD > 0 || pKpi.statusCounts.total > 0;

        if (hasMeaningfulPrior) {
          const hoursDelta = round1(cKpi.totalApprovedHours - pKpi.totalApprovedHours);
          const hoursDeltaPercent =
            pKpi.totalApprovedHours > 0
              ? round1(((cKpi.totalApprovedHours - pKpi.totalApprovedHours) / pKpi.totalApprovedHours) * 100)
              : null;
          const costDeltaIQD = cKpi.totalCostIQD - pKpi.totalCostIQD;
          const costDeltaPercent =
            pKpi.totalCostIQD > 0
              ? round1(((cKpi.totalCostIQD - pKpi.totalCostIQD) / pKpi.totalCostIQD) * 100)
              : null;
          const approvalRateDelta = round1(cKpi.approvalRatePercent - pKpi.approvalRatePercent);
          const overCapDelta = cKpi.overCapCount - pKpi.overCapCount;

          cycleComparison = {
            hasPriorData: true,
            prevCycleKey: priorKey,
            prevCycleLabel: priorCycle.rangeLabel,
            prevApprovedHours: pKpi.totalApprovedHours,
            prevTotalCostIQD: pKpi.totalCostIQD,
            prevApprovalRatePercent: pKpi.approvalRatePercent,
            prevOverCapCount: pKpi.overCapCount,
            hoursDelta,
            hoursDeltaPercent,
            costDeltaIQD,
            costDeltaPercent,
            approvalRateDelta,
            overCapDelta,
          };
        }
      }
    }

    // 9. Monthly Expenditure Trend across cycles (respecting current Faculty/Department/Rank/Search scope)
    const trendScopeEntries = enrichedTimesheets.filter(({ t, meta }) =>
      matchesFilters(t, meta, {
        applyPeriod: false,
        applyFaculty: true,
        applyDepartment: true,
        applyRank: true,
        applySearch: true,
      })
    );

    const trendMap = new Map<
      string,
      {
        cycleKey: string;
        startDate: string;
        endDate: string;
        rangeLabel: string;
        monthLabel: string;
        isActive: boolean;
        approvedHours: number;
        totalCostIQD: number;
        totalCostUSD: number;
        paidCostIQD: number;
        unpaidApprovedCostIQD: number;
        claimCount: number;
      }
    >();

    for (const { t, meta } of trendScopeEntries) {
      const effKey = resolveEffectivePayrollCycleKey(t);
      const parsed = parsePayrollCycleKey(effKey);
      if (!parsed) continue;

      const s = String(t.status || '').toUpperCase();
      if (s !== 'APPROVED' && s !== 'PAID') continue;

      let bucket = trendMap.get(parsed.key);
      if (!bucket) {
        bucket = {
          cycleKey: parsed.key,
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          rangeLabel: parsed.rangeLabel,
          monthLabel: formatMonthYearFromEndDate(parsed.endDate),
          isActive: parsed.key === activeCycleKey,
          approvedHours: 0,
          totalCostIQD: 0,
          totalCostUSD: 0,
          paidCostIQD: 0,
          unpaidApprovedCostIQD: 0,
          claimCount: 0,
        };
        trendMap.set(parsed.key, bucket);
      }

      const hrs = Number(t.hours || 0);
      const rateIQD = resolveCanonicalHourlyRateIqd(
        meta.teacher,
        ratesRaw || [],
        rawExchangeRate,
        t.locked_rate_iqd
      );
      const costIQD = Math.round(hrs * rateIQD);

      bucket.claimCount++;
      bucket.approvedHours = round1(bucket.approvedHours + hrs);
      bucket.totalCostIQD += costIQD;
      if (s === 'PAID') bucket.paidCostIQD += costIQD;
      else bucket.unpaidApprovedCostIQD += costIQD;
    }

    const monthlyTrend = Array.from(trendMap.values())
      .map((b) => ({
        ...b,
        totalCostUSD: iqdPerUsd > 0 ? roundUsd(b.totalCostIQD / iqdPerUsd) : 0,
      }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    return NextResponse.json(
      {
        success: true,
        data: {
          kpis: primaryAgg.kpis,
          cycleComparison,
          monthlyTrend,
          iqdPerUsd,
          iqdPer100Usd,
          baseCurrency,
          currencyInfo: {
            baseCurrency,
            iqdPerUsd,
            iqdPer100Usd,
            rawExchangeRate,
            iqdCashRoundingStep: Number(settingsObj?.iqd_cash_rounding_step || 250),
          },
          breakdowns: {
            ...primaryAgg.breakdowns,
            panelDepartments: panelDeptAgg,
            panelAcademicRanks: panelRankAgg,
          },
          faculties: availableFaculties,
          departments: availableDepartments,
          availableCycles,
          periodInfo: {
            selectedPeriod: effectivePeriod,
            selectedCycleKey,
            selectedCycleStart,
            selectedCycleEnd,
            selectedCycleLabel,
            isSingleCycle: isSingleCycleMode,
            weeksCount: periodWeeks.length,
            activeCycleKey,
            cycleName,
            cycleStartDate: cleanCycleStart,
            cycleEndDate: cleanCycleEnd,
            previousCycleKey: prevCycleKey,
            previousCycleLabel: prevCycle.rangeLabel,
            previousCycleStart: prevCycle.startDate,
            previousCycleEnd: prevCycle.endDate,
            previousMonthLabel: prevCycle.rangeLabel,
            previousMonthStart: prevCycle.startDate,
            previousMonthEnd: prevCycle.endDate,
            periodWeeks,
          },
          userRole: caller.role,
          isScopedToDept,
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/admin/reports] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
