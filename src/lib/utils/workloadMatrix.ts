import { AcademicRate, Timesheet, UniversityUser } from '@/types/database';
import {
  TIUPayrollCycle,
  TIUWeekBucket,
  formatPayrollCycleKey,
  formatShortMonthDay,
  getActiveTIUPayrollCycle,
  getClosedTIUPayrollCycles,
  normalizeToBaghdadDateOnly,
} from '@/lib/utils';
import { getRateIqdForTitle } from '@/lib/services/rateService';
import { getIqdPerUsd } from '@/lib/utils/currency';

export interface WorkloadCycleOption {
  id: string;
  label: string;
  rangeLabel: string;
  isActive: boolean;
  cycle: TIUPayrollCycle;
}

export interface WorkloadWeekStats {
  weekIndex: number;
  weekNumber: string; // e.g. 'W1'
  startDate: string;
  endDate: string;
  dateRangeLabel: string; // e.g. 'Nov 29 – Dec 5'
  shortRangeLabel: string; // e.g. 'Nov 29–Dec 5'
  approvedHours: number;
  pendingHours: number;
  totalHours: number;
  regularHours: number;
  overCapHours: number;
  isOverCap: boolean;
  theoreticalHours: number;
  practicalHours: number;
  courseCodes: string[];
  claimCount: number;
  /** Canonical payout amounts in IQD (matching /finance base currency) */
  approvedWeekPay: number;
  pendingWeekPay: number;
  weekPay: number;
}

export interface PriorCycleCarryoverSummary {
  totalHours: number;
  approvedHours: number;
  pendingHours: number;
  theoreticalHours: number;
  practicalHours: number;
  totalPay: number;
  approvedPay: number;
  pendingPay: number;
  courseCodes: string[];
  dates: string[];
  claimCount: number;
}

export interface FacultyWorkloadRow {
  teacherId: string;
  name: string;
  email: string;
  academicTitle: string;
  contractType: 'Full-Time' | 'Part-Time';
  weeklyCap: number;
  /** Canonical hourly rate in IQD resolved via Academic Rates (same as /finance) */
  hourlyRate: number;
  weeks: WorkloadWeekStats[];
  /** Prior-cycle classes rolled into this cycle's payroll_cycle */
  priorCycleCarryover: PriorCycleCarryoverSummary;
  cycleApprovedHours: number;
  cyclePendingHours: number;
  cycleTotalHours: number;
  /** Canonical cycle payout totals in IQD (includes prior-cycle carryover) */
  cycleApprovedPay: number;
  cyclePendingPay: number;
  cyclePay: number;
  overCapWeeksCount: number;
  totalOverCapHours: number;
  hasOverCap: boolean;
  isAvailable: boolean; // 0h logged in cycle
}

export interface DepartmentWorkloadMatrix {
  cycle: TIUPayrollCycle;
  weeks: Array<TIUWeekBucket & { shortRangeLabel: string }>;
  rows: FacultyWorkloadRow[];
  summary: {
    departmentCycleHours: number;
    departmentApprovedHours: number;
    departmentPendingHours: number;
    departmentCyclePay: number;
    departmentApprovedPay: number;
    departmentPendingPay: number;
    perWeekPay: number[];
    overCapStaffCount: number;
    totalOverCapHours: number;
    availableStaffCount: number;
    activeStaffCount: number;
    totalStaffCount: number;
  };
}

export interface WorkloadRateOptions {
  academicRates?: AcademicRate[];
  exchangeRate?: number | null;
}

const EXCLUDED_STATUSES = new Set([
  'REJECTED',
  'REJECTED_BY_DEAN',
  'REJECTED_BY_HOD',
  'REJECTED_BY_COORDINATOR',
  'EXPIRED',
  'ARCHIVED',
]);

const APPROVED_OR_PAID_STATUSES = new Set([
  'APPROVED',
  'APPROVED_BY_HOD',
  'APPROVED_BY_COORDINATOR',
  'PAID',
]);

const PENDING_REVIEW_STATUSES = new Set([
  'PENDING',
  'PENDING_DEAN',
  'PENDING_COORDINATOR',
  'PENDING_HOD_APPROVAL',
]);

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function formatOverageHours(overage: number): string {
  const rounded = round1(overage);
  return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
}

export function parseSessionTheoPracHours(
  sessionType?: string | null,
  totalHours = 0
): { theoretical: number; practical: number } {
  const hrs = Number(totalHours) || 0;
  if (hrs <= 0) return { theoretical: 0, practical: 0 };

  const s = (sessionType || '').trim();
  if (!s) return { theoretical: hrs, practical: 0 };

  const theoMatch = s.match(/Theoretical\s*(?:Session)?\s*\((\d+(?:\.\d+)?)\s*h\)/i);
  const pracMatch = s.match(/Practical\s*(?:(?:\/|\+)\s*Lab\s*)?(?:Session)?\s*\((\d+(?:\.\d+)?)\s*h\)/i);

  if (theoMatch || pracMatch) {
    const theo = theoMatch ? Number(theoMatch[1]) || 0 : 0;
    const prac = pracMatch ? Number(pracMatch[1]) || 0 : 0;
    if (theo + prac > 0) {
      return { theoretical: round1(theo), practical: round1(prac) };
    }
  }

  const lower = s.toLowerCase();
  if (lower.includes('practical') || lower.includes('lab')) {
    return { theoretical: 0, practical: round1(hrs) };
  }

  return { theoretical: round1(hrs), practical: 0 };
}

function extractCourseCode(ts: Timesheet): string | null {
  const direct = (ts.course_code || '').trim().toUpperCase();
  if (direct) return direct;

  const activity = (ts.course_activity || '').trim();
  if (activity.includes(':')) {
    const candidate = activity.split(':')[0].trim().toUpperCase();
    if (candidate && candidate.length <= 16) return candidate;
  }
  return null;
}

function toShortRangeLabel(dateRangeLabel: string): string {
  return dateRangeLabel.replace(/\s*–\s*/g, '–');
}

/**
 * Builds selectable billing cycles for the read-only cycle switcher,
 * always placing the current active TIU cycle first followed by closed past cycles.
 */
export function buildWorkloadCycleOptions(
  timesheets: Timesheet[],
  referenceDate?: Date | string | null
): WorkloadCycleOption[] {
  const activeCycle = getActiveTIUPayrollCycle(referenceDate);

  let earliestDate: string | undefined;
  for (const ts of timesheets) {
    const d = normalizeToBaghdadDateOnly(ts.date);
    if (d && (!earliestDate || d < earliestDate)) {
      earliestDate = d;
    }
  }

  // Always offer at least recent closed cycles (up to earliest claim or last 6 cycles)
  const closedCycles = getClosedTIUPayrollCycles(referenceDate, earliestDate).slice(0, 12);

  const options: WorkloadCycleOption[] = [
    {
      id: `${activeCycle.startDate}_${activeCycle.endDate}`,
      label: activeCycle.label,
      rangeLabel: activeCycle.rangeLabel,
      isActive: true,
      cycle: activeCycle,
    },
    ...closedCycles.map((c) => ({
      id: `${c.startDate}_${c.endDate}`,
      label: c.label,
      rangeLabel: c.rangeLabel,
      isActive: false,
      cycle: c,
    })),
  ];

  return options;
}

/**
 * Resolves a faculty member's official hourly rate in canonical IQD,
 * using the exact same lookup order as Finance (`payrollService.ts`):
 * 1. Exact case-insensitive match against `academic_rates` by `academic_title`
 *    (`hourly_rate_iqd` if > 0, else `hourly_rate` if > 1000, else `hourly_rate * iqdPerUsd`)
 * 2. Fallback to user's stored `hourly_rate` if already in IQD (> 1000)
 * 3. Canonical fallback via `getRateIqdForTitle(academic_title || role, academicRates)`
 */
export function resolveFacultyHourlyRateIqd(
  member: Pick<UniversityUser, 'academic_title' | 'role' | 'hourly_rate'>,
  academicRates: AcademicRate[] = [],
  exchangeRate?: number | null
): number {
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const rawTitle = (member.academic_title || '').trim();

  if (rawTitle && academicRates.length > 0) {
    const matchedRate = academicRates.find(
      (r) => r.title && r.title.toLowerCase().trim() === rawTitle.toLowerCase()
    );
    if (matchedRate) {
      if (matchedRate.hourly_rate_iqd != null && Number(matchedRate.hourly_rate_iqd) > 0) {
        return Number(matchedRate.hourly_rate_iqd);
      }
      if (Number(matchedRate.hourly_rate) > 1000) {
        return Number(matchedRate.hourly_rate);
      }
      if (Number(matchedRate.hourly_rate) > 0) {
        return Math.round(Number(matchedRate.hourly_rate) * iqdPerUsd);
      }
    }
  }

  if (member.hourly_rate != null && Number(member.hourly_rate) > 1000) {
    return Number(member.hourly_rate);
  }

  const fallback = getRateIqdForTitle(rawTitle || member.role || 'Lecturer', academicRates);
  if (fallback > 0 && fallback <= 1000) {
    return Math.round(fallback * iqdPerUsd);
  }
  return fallback;
}

/**
 * Single source of truth for whether a timesheet belongs to a given TIU billing cycle:
 * - In-cycle teaching date (`[cycle.startDate, cycle.endDate]`), OR
 * - Prior-cycle carryover (`date < cycle.startDate`) explicitly stamped to `cycle`
 *   (or unstamped pending review when evaluating the current active cycle).
 */
export function classifyTimesheetForWorkloadCycle(
  ts: Pick<Timesheet, 'date' | 'status' | 'payroll_cycle'>,
  cycle: TIUPayrollCycle,
  isSelectedCurrentActiveCycle: boolean
): 'in-cycle' | 'carryover' | 'outside' {
  const tsDate = normalizeToBaghdadDateOnly(ts.date);
  if (!tsDate) return 'outside';

  const selectedCycleKey = formatPayrollCycleKey(cycle.startDate, cycle.endDate);
  const rawStatus = String(ts.status || '').toUpperCase();
  const isInCycleDate = tsDate >= cycle.startDate && tsDate <= cycle.endDate;
  if (isInCycleDate) return 'in-cycle';

  const stampedCycle = (ts.payroll_cycle || '').trim();
  const isPriorCycleCarryover =
    tsDate < cycle.startDate &&
    (stampedCycle === selectedCycleKey ||
      (!stampedCycle && isSelectedCurrentActiveCycle && PENDING_REVIEW_STATUSES.has(rawStatus)));

  return isPriorCycleCarryover ? 'carryover' : 'outside';
}

export function isTimesheetInWorkloadCycle(
  ts: Pick<Timesheet, 'date' | 'status' | 'payroll_cycle'>,
  cycle: TIUPayrollCycle,
  isSelectedCurrentActiveCycle = true
): boolean {
  return classifyTimesheetForWorkloadCycle(ts, cycle, isSelectedCurrentActiveCycle) !== 'outside';
}

/**
 * Aggregates department faculty weekly extra-hours workload and payouts for a billing cycle.
 * Uses the exact same official Academic Rates lookup and active-hours filtering as Finance
 * (strictly excluding REJECTED and EXPIRED claims).
 */
export function buildDepartmentWorkloadMatrix(
  facultyList: UniversityUser[],
  timesheets: Timesheet[],
  cycle: TIUPayrollCycle,
  rateOptions?: WorkloadRateOptions
): DepartmentWorkloadMatrix {
  const academicRates = rateOptions?.academicRates || [];
  const exchangeRate = rateOptions?.exchangeRate;

  const weeks = cycle.weeks.map((w) => ({
    ...w,
    shortRangeLabel: toShortRangeLabel(w.dateRangeLabel),
  }));

  // Deduplicate faculty members by id
  const facultyById = new Map<string, UniversityUser>();
  for (const member of facultyList) {
    if (!member?.id) continue;
    if (member.role === 'SUPER_ADMIN') continue;
    if (!facultyById.has(member.id)) {
      facultyById.set(member.id, member);
    }
  }

  // Deduplicate timesheets by id
  const uniqueTimesheets = new Map<string, Timesheet>();
  for (const ts of timesheets) {
    if (!ts?.id) continue;
    if (!uniqueTimesheets.has(ts.id)) {
      uniqueTimesheets.set(ts.id, ts);
    }
  }

  const selectedCycleKey = formatPayrollCycleKey(cycle.startDate, cycle.endDate);
  const currentActiveCycle = getActiveTIUPayrollCycle();
  const isSelectedCurrentActiveCycle =
    formatPayrollCycleKey(currentActiveCycle.startDate, currentActiveCycle.endDate) === selectedCycleKey;

  // Group eligible claims by teacherId:
  // - inCycleClaims: dateCompleted falls inside [cycle.startDate, cycle.endDate] -> placed into W1-W5 buckets
  // - carryoverClaims: dateCompleted < cycle.startDate AND billed in this cycle (payroll_cycle === selectedCycleKey,
  //   or pending without explicit payroll_cycle when viewing the current active cycle)
  const claimsByTeacher = new Map<string, Timesheet[]>();
  const carryoverByTeacher = new Map<string, Timesheet[]>();
  uniqueTimesheets.forEach((ts) => {
    const rawStatus = String(ts.status || '').toUpperCase();
    if (EXCLUDED_STATUSES.has(rawStatus)) return;
    if (!APPROVED_OR_PAID_STATUSES.has(rawStatus) && !PENDING_REVIEW_STATUSES.has(rawStatus)) {
      return;
    }

    const tid = ts.teacher_id || ts.teacher?.id;
    if (!tid) return;

    const classification = classifyTimesheetForWorkloadCycle(ts, cycle, isSelectedCurrentActiveCycle);
    if (classification === 'outside') return;

    // Ensure faculty member exists if claim belongs to department scope
    if (!facultyById.has(tid) && ts.teacher && ts.teacher.role !== 'SUPER_ADMIN') {
      facultyById.set(tid, ts.teacher);
    }

    if (classification === 'in-cycle') {
      const bucket = claimsByTeacher.get(tid);
      if (bucket) bucket.push(ts);
      else claimsByTeacher.set(tid, [ts]);
    } else if (classification === 'carryover') {
      const bucket = carryoverByTeacher.get(tid);
      if (bucket) bucket.push(ts);
      else carryoverByTeacher.set(tid, [ts]);
    }
  });

  const rows: FacultyWorkloadRow[] = [];

  facultyById.forEach((member, teacherId) => {
    const cap = member.max_weekly_hours != null ? Number(member.max_weekly_hours) : 8.0;
    const emp = String(member.employment_type || '').toUpperCase();
    const contractType: 'Full-Time' | 'Part-Time' =
      emp.includes('PART') || emp === 'PT' ? 'Part-Time' : 'Full-Time';
    const rawTitle = (member.academic_title || '').trim();
    const academicTitle =
      rawTitle && rawTitle.toLowerCase() !== 'head of department' ? rawTitle : 'Lecturer';
    const hourlyRate = resolveFacultyHourlyRateIqd(
      {
        academic_title: rawTitle || academicTitle,
        role: member.role,
        hourly_rate: member.hourly_rate,
      },
      academicRates,
      exchangeRate
    );

    const teacherClaims = claimsByTeacher.get(teacherId) || [];
    const teacherCarryoverClaims = carryoverByTeacher.get(teacherId) || [];

    const weekStats: WorkloadWeekStats[] = weeks.map((w) => {
      let approvedHours = 0;
      let pendingHours = 0;
      let theoreticalHours = 0;
      let practicalHours = 0;
      let claimCount = 0;
      const courseSet = new Set<string>();

      for (const ts of teacherClaims) {
        const tsDate = normalizeToBaghdadDateOnly(ts.date);
        if (!tsDate || tsDate < w.startDate || tsDate > w.endDate) continue;

        const hrs = Number(ts.hours) || 0;
        if (hrs <= 0) continue;

        const rawStatus = String(ts.status || '').toUpperCase();
        if (APPROVED_OR_PAID_STATUSES.has(rawStatus)) {
          approvedHours += hrs;
        } else if (PENDING_REVIEW_STATUSES.has(rawStatus)) {
          pendingHours += hrs;
        } else {
          continue;
        }

        claimCount++;
        const split = parseSessionTheoPracHours(ts.session_type, hrs);
        theoreticalHours += split.theoretical;
        practicalHours += split.practical;

        const code = extractCourseCode(ts);
        if (code) courseSet.add(code);
      }

      approvedHours = round1(approvedHours);
      pendingHours = round1(pendingHours);
      const totalHours = round1(approvedHours + pendingHours);
      const overCapHours = round1(Math.max(0, totalHours - cap));
      const regularHours = round1(Math.min(totalHours, cap));
      const approvedWeekPay = Math.round(approvedHours * hourlyRate);
      const pendingWeekPay = Math.round(pendingHours * hourlyRate);
      const weekPay = Math.round(totalHours * hourlyRate);

      return {
        weekIndex: w.weekIndex,
        weekNumber: w.weekNumber,
        startDate: w.startDate,
        endDate: w.endDate,
        dateRangeLabel: w.dateRangeLabel,
        shortRangeLabel: w.shortRangeLabel,
        approvedHours,
        pendingHours,
        totalHours,
        regularHours,
        overCapHours,
        isOverCap: overCapHours > 0,
        theoreticalHours: round1(theoreticalHours),
        practicalHours: round1(practicalHours),
        courseCodes: Array.from(courseSet).sort((a, b) =>
          a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
        ),
        claimCount,
        approvedWeekPay,
        pendingWeekPay,
        weekPay,
      };
    });

    // Aggregate prior-cycle carryover claims rolled into this settlement cycle
    let carryApproved = 0;
    let carryPending = 0;
    let carryTheo = 0;
    let carryPrac = 0;
    let carryCount = 0;
    const carryCourseSet = new Set<string>();
    const carryDateSet = new Set<string>();

    for (const ts of teacherCarryoverClaims) {
      const hrs = Number(ts.hours) || 0;
      if (hrs <= 0) continue;
      const rawStatus = String(ts.status || '').toUpperCase();
      if (APPROVED_OR_PAID_STATUSES.has(rawStatus)) {
        carryApproved += hrs;
      } else if (PENDING_REVIEW_STATUSES.has(rawStatus)) {
        carryPending += hrs;
      } else {
        continue;
      }
      carryCount++;
      const split = parseSessionTheoPracHours(ts.session_type, hrs);
      carryTheo += split.theoretical;
      carryPrac += split.practical;
      const code = extractCourseCode(ts);
      if (code) carryCourseSet.add(code);
      const shortDate = formatShortMonthDay(ts.date);
      if (shortDate) carryDateSet.add(shortDate);
    }

    carryApproved = round1(carryApproved);
    carryPending = round1(carryPending);
    const carryTotal = round1(carryApproved + carryPending);
    const priorCycleCarryover: PriorCycleCarryoverSummary = {
      totalHours: carryTotal,
      approvedHours: carryApproved,
      pendingHours: carryPending,
      theoreticalHours: round1(carryTheo),
      practicalHours: round1(carryPrac),
      totalPay: Math.round(carryTotal * hourlyRate),
      approvedPay: Math.round(carryApproved * hourlyRate),
      pendingPay: Math.round(carryPending * hourlyRate),
      courseCodes: Array.from(carryCourseSet).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
      ),
      dates: Array.from(carryDateSet),
      claimCount: carryCount,
    };

    const cycleApprovedHours = round1(
      weekStats.reduce((s, w) => s + w.approvedHours, 0) + priorCycleCarryover.approvedHours
    );
    const cyclePendingHours = round1(
      weekStats.reduce((s, w) => s + w.pendingHours, 0) + priorCycleCarryover.pendingHours
    );
    const cycleTotalHours = round1(cycleApprovedHours + cyclePendingHours);
    const cycleApprovedPay = Math.round(cycleApprovedHours * hourlyRate);
    const cyclePendingPay = Math.round(cyclePendingHours * hourlyRate);
    const cyclePay = Math.round(cycleTotalHours * hourlyRate);
    const overCapWeeksCount = weekStats.filter((w) => w.isOverCap).length;
    const totalOverCapHours = round1(weekStats.reduce((s, w) => s + w.overCapHours, 0));

    rows.push({
      teacherId,
      name: member.name || 'Faculty Member',
      email: member.email || '',
      academicTitle,
      contractType,
      weeklyCap: cap,
      hourlyRate,
      weeks: weekStats,
      priorCycleCarryover,
      cycleApprovedHours,
      cyclePendingHours,
      cycleTotalHours,
      cycleApprovedPay,
      cyclePendingPay,
      cyclePay,
      overCapWeeksCount,
      totalOverCapHours,
      hasOverCap: overCapWeeksCount > 0,
      isAvailable: cycleTotalHours === 0,
    });
  });

  const departmentApprovedHours = round1(rows.reduce((s, r) => s + r.cycleApprovedHours, 0));
  const departmentPendingHours = round1(rows.reduce((s, r) => s + r.cyclePendingHours, 0));
  const departmentCycleHours = round1(departmentApprovedHours + departmentPendingHours);
  const departmentApprovedPay = rows.reduce((s, r) => s + r.cycleApprovedPay, 0);
  const departmentPendingPay = rows.reduce((s, r) => s + r.cyclePendingPay, 0);
  const departmentCyclePay = rows.reduce((s, r) => s + r.cyclePay, 0);
  const perWeekPay = weeks.map((_, idx) =>
    rows.reduce((s, r) => s + (r.weeks[idx]?.weekPay || 0), 0)
  );
  const overCapStaffCount = rows.filter((r) => r.hasOverCap).length;
  const totalOverCapHours = round1(rows.reduce((s, r) => s + r.totalOverCapHours, 0));
  const availableStaffCount = rows.filter((r) => r.isAvailable).length;
  const activeStaffCount = rows.length - availableStaffCount;

  return {
    cycle,
    weeks,
    rows,
    summary: {
      departmentCycleHours,
      departmentApprovedHours,
      departmentPendingHours,
      departmentCyclePay,
      departmentApprovedPay,
      departmentPendingPay,
      perWeekPay,
      overCapStaffCount,
      totalOverCapHours,
      availableStaffCount,
      activeStaffCount,
      totalStaffCount: rows.length,
    },
  };
}
