import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Institutional Academic Calendar Helpers (Iraq / Kurdistan Regional Government)
 * 
 * - Academic Week: Starts on Sunday (00:00:00.000) and ends on Saturday (23:59:59.999).
 * - Official Working Days: Sunday, Monday, Tuesday, Wednesday, Thursday.
 * - Official Weekend: Friday (5) and Saturday (6).
 */

export interface UniversityWeekBounds {
  startDate: string;      // YYYY-MM-DD (Sunday)
  endDate: string;        // YYYY-MM-DD (Saturday)
  workingEndDate: string; // YYYY-MM-DD (Thursday)
  weekStart: Date;        // Sunday 00:00:00.000
  weekEnd: Date;          // Saturday 23:59:59.999
  workingWeekEnd: Date;   // Thursday 23:59:59.999
  label: string;          // e.g. "Week of Nov 1 – Nov 7"
  dateRangeLabel: string; // e.g. "Nov 1 – Nov 7" or "Oct 25 – Oct 31"
}

export const BAGHDAD_TIME_ZONE = 'Asia/Baghdad';

export const MONTH_SHORT_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

function formatDateInBaghdad(dt: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: BAGHDAD_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  } catch {
    // Fallback to fixed UTC+3 arithmetic if Intl timezone data is unavailable
  }

  const baghdad = new Date(dt.getTime() + 3 * 60 * 60 * 1000);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${baghdad.getUTCFullYear()}-${pad(baghdad.getUTCMonth() + 1)}-${pad(baghdad.getUTCDate())}`;
}

/**
 * Returns the YYYY-MM-DD calendar date in Asia/Baghdad (UTC+3).
 * Literal YYYY-MM-DD date-only strings are preserved without timezone shifting;
 * Date instances and full ISO timestamps are converted to Asia/Baghdad.
 */
export function getBaghdadDateStr(date?: Date | string | null): string {
  if (typeof date === 'string') {
    const trimmed = date.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    if (trimmed.length > 0) {
      const parsed = new Date(trimmed);
      if (!isNaN(parsed.getTime())) {
        return formatDateInBaghdad(parsed);
      }
    }
  }

  if (date instanceof Date && !isNaN(date.getTime())) {
    return formatDateInBaghdad(date);
  }

  return formatDateInBaghdad(new Date());
}

/**
 * Normalizes a date-only string, Date, or parseable timestamp to YYYY-MM-DD in Asia/Baghdad.
 * Returns null for empty, whitespace-only, or unparseable inputs instead of falling back to today.
 */
export function normalizeToBaghdadDateOnly(value?: Date | string | null): string | null {
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : getBaghdadDateStr(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      check.getUTCFullYear() === y &&
      check.getUTCMonth() === m - 1 &&
      check.getUTCDate() === d
    ) {
      return trimmed;
    }
    return null;
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return getBaghdadDateStr(parsed);
  }
  return null;
}

export function parseAcademicDateInput(dateInput: Date | string | null | undefined): Date {
  if (!dateInput) {
    const todayBaghdad = getBaghdadDateStr();
    const [y, m, d] = todayBaghdad.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : getBaghdadDateStr(trimmed);
      const [y, m, d] = dateStr.split('-').map(Number);
      return new Date(y, m - 1, d, 12, 0, 0);
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      const dateStr = getBaghdadDateStr(parsed);
      const [y, m, d] = dateStr.split('-').map(Number);
      return new Date(y, m - 1, d, 12, 0, 0);
    }
  }
  if (dateInput instanceof Date && !isNaN(dateInput.getTime())) {
    const dateStr = getBaghdadDateStr(dateInput);
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  const todayBaghdad = getBaghdadDateStr();
  const [y, m, d] = todayBaghdad.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

/**
 * Returns true if the date falls on Friday (5) or Saturday (6) - Official University Weekend.
 */
export function isUniversityWeekend(dateInput: Date | string | null | undefined): boolean {
  const d = parseAcademicDateInput(dateInput);
  const day = d.getDay();
  return day === 5 || day === 6;
}

/**
 * Calculates academic week boundaries for Iraq/KRG universities:
 * Starts Sunday 00:00:00.000 and ends Saturday 23:59:59.999.
 */
export function getUniversityWeekBounds(dateInput: Date | string | null | undefined): UniversityWeekBounds {
  const d = parseAcademicDateInput(dateInput);
  const day = d.getDay(); // 0 = Sunday, 1 = Monday, ..., 5 = Friday, 6 = Saturday

  // Sunday = subtract day
  const weekStart = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day, 0, 0, 0, 0);
  // Saturday = add 6 - day
  const weekEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (6 - day), 23, 59, 59, 999);
  // Thursday = add 4 - day (working week end)
  const workingWeekEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (4 - day), 23, 59, 59, 999);

  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const toIso = (dt: Date) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

  const startDate = toIso(weekStart);
  const endDate = toIso(weekEnd);
  const workingEndDate = toIso(workingWeekEnd);

  const sunMonth = weekStart.toLocaleDateString('en-US', { month: 'short' });
  const satMonth = weekEnd.toLocaleDateString('en-US', { month: 'short' });

  const label = `Week of ${sunMonth} ${weekStart.getDate()} – ${satMonth} ${weekEnd.getDate()}`;
  const dateRangeLabel = `${sunMonth} ${weekStart.getDate()} – ${satMonth} ${weekEnd.getDate()}`;

  return {
    startDate,
    endDate,
    workingEndDate,
    weekStart,
    weekEnd,
    workingWeekEnd,
    label,
    dateRangeLabel,
  };
}

/**
 * Returns the default working date: today in Asia/Baghdad if Sunday–Thursday,
 * or the most recent Thursday if opened on Friday or Saturday.
 */
export function getDefaultWorkingDate(fromDateInput?: Date | string | null): string {
  const baghdadDateStr = getBaghdadDateStr(fromDateInput);
  const d = parseAcademicDateInput(baghdadDateStr);
  const day = d.getDay();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const toIso = (dt: Date) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

  if (day === 5) {
    // Friday -> previous Thursday (1 day ago)
    const prevThu = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12, 0, 0);
    return toIso(prevThu);
  }
  if (day === 6) {
    // Saturday -> previous Thursday (2 days ago)
    const prevThu = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 2, 12, 0, 0);
    return toIso(prevThu);
  }
  return baghdadDateStr;
}

/**
 * Tishk International University (TIU) Official Payroll Cycle Definitions:
 * - Working Days: Sunday through Thursday (Friday and Saturday are weekend days).
 * - Cycle End Date: The LAST THURSDAY of the payroll month.
 * - Cycle Start Date: The FIRST SUNDAY after the previous month's last Thursday (Previous Month's Last Thursday + 3 days).
 */

export interface TIUWeekBucket {
  weekIndex: number;
  weekNumber: string;
  startDate: string;      // Sunday (YYYY-MM-DD)
  endDate: string;        // Saturday (YYYY-MM-DD) or cycle end date
  workingEndDate: string; // Thursday (YYYY-MM-DD)
  dateRangeLabel: string; // e.g. "Nov 1 – 7"
}

export interface TIUPayrollCycle {
  year: number;
  monthIndex: number;
  startDate: string;          // Sunday (YYYY-MM-DD)
  endDate: string;            // Last Thursday (YYYY-MM-DD)
  rangeLabel: string;         // e.g. "Nov 29 - Dec 31"
  label: string;              // e.g. "Active Cycle: Nov 29 - Dec 31"
  previousCycleLabel: string; // e.g. "Previous Cycle: Sep 27 - Oct 29"
  weeksCount: number;
  weeks: TIUWeekBucket[];
}

export interface ActiveCycleSubmissionBounds {
  startDate: string;
  endDate: string;
  maxSelectableDate: string;
  todayStr: string;
  label: string;
  rangeLabel: string;
}

/** @deprecated Legacy preset card shape; retained until M2 removes CycleSettingsModal presets. */
export interface TIUPayrollPresetBox {
  id: string;
  name: string;        // e.g. "Nov 2026"
  badge: 'Previous' | 'Current' | 'Next';
  dateRange: string;   // e.g. "Nov 1 – Nov 26"
  startDate: string;   // "2026-11-01"
  endDate: string;     // "2026-11-26"
  weeksCount: number;  // 4
  isCurrent: boolean;  // true for Current
  cycleName: string;   // "Active Cycle: Nov 1 - Nov 26"
  year: number;
  monthIndex: number;
}

/**
 * Formats a start/end YYYY-MM-DD pair using pure month-name lookup (e.g. "Nov 29 - Dec 31").
 */
export function formatTIUCycleDateRange(startDateStr: string, endDateStr: string): string {
  if (!startDateStr || !endDateStr) return '';
  const cleanStart = normalizeToBaghdadDateOnly(startDateStr) ?? String(startDateStr).trim().split('T')[0];
  const cleanEnd = normalizeToBaghdadDateOnly(endDateStr) ?? String(endDateStr).trim().split('T')[0];
  const startParts = cleanStart.split('-').map(Number);
  const endParts = cleanEnd.split('-').map(Number);
  if (startParts.length !== 3 || endParts.length !== 3) {
    return `${cleanStart} - ${cleanEnd}`;
  }

  const [, sm, sd] = startParts;
  const [, em, ed] = endParts;
  const sMonth = MONTH_SHORT_NAMES[sm - 1];
  const eMonth = MONTH_SHORT_NAMES[em - 1];
  if (!sMonth || !eMonth || isNaN(sd) || isNaN(ed)) {
    return `${cleanStart} - ${cleanEnd}`;
  }
  return `${sMonth} ${sd} - ${eMonth} ${ed}`;
}

/**
 * Formats a TIU cycle label as "Active Cycle: ..." or "Closed Cycle: ...".
 */
export function formatTIUCycleLabel(
  cycleOrDates: { startDate: string; endDate: string },
  mode: 'active' | 'closed' = 'active'
): string {
  const range = formatTIUCycleDateRange(cycleOrDates.startDate, cycleOrDates.endDate);
  if (!range) {
    return mode === 'closed' ? 'Closed Cycle' : 'Active Cycle';
  }
  return mode === 'closed' ? `Closed Cycle: ${range}` : `Active Cycle: ${range}`;
}

/**
 * Finds the last Thursday of the given month (0-indexed month).
 */
export function getLastThursdayOfMonth(year: number, monthIndex: number): Date {
  // Day 0 of next month is the last calendar day of monthIndex
  const d = new Date(year, monthIndex + 1, 0, 12, 0, 0);
  while (d.getDay() !== 4) {
    d.setDate(d.getDate() - 1);
  }
  return d;
}

/**
 * Computes the official TIU payroll cycle for a given calendar month:
 * Starts Sunday after previous month's last Thursday, ends on current month's last Thursday.
 */
export function getTIUPayrollCycleForMonth(year: number, monthIndex: number): TIUPayrollCycle {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const toIso = (dt: Date) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

  // Previous month's last Thursday
  const prevLastThu = getLastThursdayOfMonth(year, monthIndex - 1);
  // Start date: Sunday after previous month's last Thursday (+3 days: Fri, Sat weekend skipped)
  const startDt = new Date(prevLastThu.getFullYear(), prevLastThu.getMonth(), prevLastThu.getDate() + 3, 12, 0, 0, 0);
  // End date: Last Thursday of current month
  const endDt = getLastThursdayOfMonth(year, monthIndex);

  const startDate = toIso(startDt);
  const endDate = toIso(endDt);

  const rangeLabel = formatTIUCycleDateRange(startDate, endDate);
  const label = formatTIUCycleLabel({ startDate, endDate }, 'active');
  const previousCycleLabel = `Previous Cycle: ${rangeLabel}`;

  // Generate full Sunday–Saturday (Sunday–Thursday working) weekly buckets
  const weeks: TIUWeekBucket[] = [];
  let curSunday = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate(), 12, 0, 0);
  const lastSunday = new Date(endDt.getFullYear(), endDt.getMonth(), endDt.getDate() - endDt.getDay(), 12, 0, 0);

  let idx = 1;
  while (curSunday <= lastSunday) {
    const curSaturday = new Date(curSunday.getFullYear(), curSunday.getMonth(), curSunday.getDate() + 6, 12, 0, 0);
    const curThu = new Date(curSunday.getFullYear(), curSunday.getMonth(), curSunday.getDate() + 4, 12, 0, 0);

    const wStart = toIso(curSunday);
    const wSat = toIso(curSaturday);
    const wThu = toIso(curThu);

    const startM = MONTH_SHORT_NAMES[curSunday.getMonth()];
    const endM = MONTH_SHORT_NAMES[curSaturday.getMonth()];
    const dateRangeLabel = startM === endM
      ? `${startM} ${curSunday.getDate()} – ${curSaturday.getDate()}`
      : `${startM} ${curSunday.getDate()} – ${endM} ${curSaturday.getDate()}`;

    weeks.push({
      weekIndex: idx,
      weekNumber: `W${idx}`,
      startDate: wStart,
      endDate: wSat,
      workingEndDate: wThu,
      dateRangeLabel,
    });
    idx++;
    curSunday = new Date(curSunday.getFullYear(), curSunday.getMonth(), curSunday.getDate() + 7, 12, 0, 0);
  }

  return {
    year: endDt.getFullYear(),
    monthIndex: endDt.getMonth(),
    startDate,
    endDate,
    rangeLabel,
    label,
    previousCycleLabel,
    weeksCount: weeks.length,
    weeks,
  };
}

/**
 * @deprecated Retained until M4/M2 cleanup; use getClosedTIUPayrollCycles for cycle history.
 * Calculates the exact prior TIU payroll cycle given an active cycle's start date.
 */
export function getPreviousTIUPayrollCycle(currentCycleStart: string): TIUPayrollCycle {
  const parsed = parseAcademicDateInput(currentCycleStart);
  // Previous cycle ends 3 days before current cycle starts (Thursday)
  const prevEnd = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() - 3, 12, 0, 0);
  const cycle = getTIUPayrollCycleForMonth(prevEnd.getFullYear(), prevEnd.getMonth());
  return {
    ...cycle,
    label: `Previous Cycle: ${cycle.startDate} - ${cycle.endDate}`,
  };
}

/**
 * @deprecated Manual cycle advancing has been replaced by automatic date-driven cycles; retained until M2 deletes close route.
 * Calculates the next official TIU payroll cycle following the current cycle's end date.
 */
export function getNextTIUPayrollCycle(currentCycleEnd: string): TIUPayrollCycle {
  const parsed = parseAcademicDateInput(currentCycleEnd);
  const cleanEnd = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  const currentMonthCycle = getTIUPayrollCycleForMonth(parsed.getFullYear(), parsed.getMonth());

  if (cleanEnd >= currentMonthCycle.endDate) {
    return getTIUPayrollCycleForMonth(parsed.getFullYear(), parsed.getMonth() + 1);
  }
  return currentMonthCycle;
}

/**
 * Determines the active TIU payroll month for any given reference date (resolved in Asia/Baghdad).
 * If reference date is after the last Thursday of the calendar month,
 * the active cycle rolls forward to the following month.
 */
export function getActiveTIUYearMonth(referenceDate?: Date | string | null): { year: number; monthIndex: number } {
  const dStr = getBaghdadDateStr(referenceDate);
  const d = parseAcademicDateInput(dStr);
  const year = d.getFullYear();
  const monthIndex = d.getMonth();

  const lastThu = getLastThursdayOfMonth(year, monthIndex);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const lastThuStr = `${lastThu.getFullYear()}-${pad(lastThu.getMonth() + 1)}-${pad(lastThu.getDate())}`;

  if (dStr > lastThuStr) {
    const nextMonth = new Date(year, monthIndex + 1, 1, 12, 0, 0);
    return {
      year: nextMonth.getFullYear(),
      monthIndex: nextMonth.getMonth(),
    };
  }

  return { year, monthIndex };
}

/**
 * Calculates the active TIU payroll cycle based on today's date in Asia/Baghdad (or reference date).
 */
export function getActiveTIUPayrollCycle(referenceDate?: Date | string | null): TIUPayrollCycle {
  const { year, monthIndex } = getActiveTIUYearMonth(getBaghdadDateStr(referenceDate));
  return getTIUPayrollCycleForMonth(year, monthIndex);
}

/**
 * Maps any date (including Fri/Sat weekend gaps) to its governing TIU payroll cycle consistently.
 */
export function getTIUPayrollCycleForDate(dateInput: Date | string): TIUPayrollCycle {
  const { year, monthIndex } = getActiveTIUYearMonth(getBaghdadDateStr(dateInput));
  return getTIUPayrollCycleForMonth(year, monthIndex);
}

/**
 * Returns closed TIU payroll cycles strictly prior to the active cycle's startDate,
 * ordered newest-first and formatted with "Closed Cycle: ...". Never returns active or future cycles.
 */
export function getClosedTIUPayrollCycles(
  referenceDate?: Date | string | null,
  earliestDateStr?: string
): TIUPayrollCycle[] {
  const activeCycle = getActiveTIUPayrollCycle(referenceDate);
  const cleanEarliest = normalizeToBaghdadDateOnly(earliestDateStr);
  const maxCycles = cleanEarliest ? 36 : 12;

  const closedCycles: TIUPayrollCycle[] = [];
  for (let offset = 1; offset <= maxCycles; offset++) {
    const targetDt = new Date(activeCycle.year, activeCycle.monthIndex - offset, 1, 12, 0, 0);
    const cycle = getTIUPayrollCycleForMonth(targetDt.getFullYear(), targetDt.getMonth());
    if (cycle.endDate >= activeCycle.startDate) {
      continue;
    }
    if (cleanEarliest && cycle.endDate < cleanEarliest) {
      break;
    }
    closedCycles.push({
      ...cycle,
      label: formatTIUCycleLabel(cycle, 'closed'),
    });
  }

  return closedCycles;
}

export interface TwoCycleSubmissionBounds {
  minDate: string; // previousCycle.startDate
  maxDate: string; // todayStr (Asia/Baghdad)
  todayStr: string;
  activeCycle: TIUPayrollCycle;
  previousCycle: TIUPayrollCycle;
}

/**
 * Canonical financial payroll cycle key format: 'YYYY-MM-DD_YYYY-MM-DD'
 */
export function formatPayrollCycleKey(startDate?: string | null, endDate?: string | null): string {
  const s = normalizeToBaghdadDateOnly(startDate);
  const e = normalizeToBaghdadDateOnly(endDate);
  if (!s || !e) return '';
  return `${s}_${e}`;
}

export function parsePayrollCycleKey(key?: string | null): {
  key: string;
  startDate: string;
  endDate: string;
  rangeLabel: string;
  label: string;
} | null {
  if (!key || typeof key !== 'string') return null;
  const trimmed = key.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/);
  if (!match) return null;
  const startDate = match[1];
  const endDate = match[2];
  const rangeLabel = formatTIUCycleDateRange(startDate, endDate) || `${startDate} – ${endDate}`;
  return {
    key: `${startDate}_${endDate}`,
    startDate,
    endDate,
    rangeLabel,
    label: `Cycle: ${rangeLabel}`,
  };
}

/**
 * Maps a teaching date (dateCompleted) to the canonical TIU cycle key containing it.
 */
export function getPayrollCycleKeyForDate(dateInput?: Date | string | null): string {
  const clean = normalizeToBaghdadDateOnly(dateInput);
  if (!clean) return '';
  const cycle = getTIUPayrollCycleForDate(clean);
  return formatPayrollCycleKey(cycle.startDate, cycle.endDate);
}

/**
 * Resolves the governing financial payrollCycle key for any timesheet/claim:
 * 1. Persisted `payroll_cycle` column (stamped on Coordinator approval / backfilled for legacy rows)
 * 2. Persisted `billing_cycle` relation (`start_date`..`end_date`) if present on settled/approved rows
 * 3. Fallback to the TIU cycle containing `date` (dateCompleted)
 */
export function resolveEffectivePayrollCycleKey(row?: {
  payroll_cycle?: string | null;
  billing_cycle?: ClaimBillingCycleLike | ClaimBillingCycleLike[] | null;
  date?: string | null;
  status?: string | null;
} | null): string {
  if (!row) return '';
  if (row.payroll_cycle && parsePayrollCycleKey(row.payroll_cycle)) {
    return row.payroll_cycle.trim();
  }
  const rawStatus = String(row.status || '').trim().toUpperCase();
  const isSettledOrApproved = rawStatus === 'APPROVED' || rawStatus === 'PAID';
  const rawCycle = row.billing_cycle;
  const cycleObj = Array.isArray(rawCycle) ? (rawCycle[0] ?? null) : (rawCycle ?? null);
  if (isSettledOrApproved && cycleObj?.start_date && cycleObj?.end_date) {
    const k = formatPayrollCycleKey(cycleObj.start_date, cycleObj.end_date);
    if (k) return k;
  }
  if (row.date) {
    return getPayrollCycleKeyForDate(row.date);
  }
  return '';
}

/**
 * Returns formatted short month/day label (e.g. "Nov 25" or "Dec 29") for a YYYY-MM-DD date.
 */
export function formatShortMonthDay(dateInput?: Date | string | null): string {
  const clean = normalizeToBaghdadDateOnly(dateInput);
  if (!clean) return '';
  const [, m, d] = clean.split('-').map(Number);
  const monthName = MONTH_SHORT_NAMES[(m || 1) - 1] || '';
  return monthName ? `${monthName} ${d}` : clean;
}

/**
 * Determines whether a class taught on `dateCompleted` belongs to an earlier TIU cycle
 * than the financial settlement cycle (`payrollCycleKey`, or the current active cycle if pending).
 */
export function getPriorCycleClassInfo(
  dateCompleted?: string | null,
  payrollCycleKey?: string | null,
  referenceDate?: Date | string | null
): {
  isPriorCycle: boolean;
  shortDateLabel: string;
  teachingCycleRange: string;
  settlementCycleRange: string;
  auditLabel: string;
} {
  const cleanDate = normalizeToBaghdadDateOnly(dateCompleted);
  if (!cleanDate) {
    return {
      isPriorCycle: false,
      shortDateLabel: '',
      teachingCycleRange: '',
      settlementCycleRange: '',
      auditLabel: '',
    };
  }

  const parsedSettlement = parsePayrollCycleKey(payrollCycleKey);
  const activeCycle = getActiveTIUPayrollCycle(referenceDate);
  const settlementStart = parsedSettlement ? parsedSettlement.startDate : activeCycle.startDate;
  const settlementRange = parsedSettlement ? parsedSettlement.rangeLabel : activeCycle.rangeLabel;

  const isPriorCycle = cleanDate < settlementStart;
  const shortDateLabel = formatShortMonthDay(cleanDate);
  const teachingCycle = getTIUPayrollCycleForDate(cleanDate);

  return {
    isPriorCycle,
    shortDateLabel,
    teachingCycleRange: teachingCycle.rangeLabel,
    settlementCycleRange: settlementRange,
    auditLabel: isPriorCycle ? `Prior Cycle Class • ${shortDateLabel}` : '',
  };
}

/**
 * Returns HoD submission/edit date bounds:
 * Allows any working day from the start of the 1 previous TIU cycle up through today (Asia/Baghdad).
 * Disables future dates and dates older than 1 previous cycle.
 */
export function getPreviousAndActiveSubmissionBounds(
  referenceDate?: Date | string | null,
  overrideActiveStartEnd?: { startDate?: string | null; endDate?: string | null; label?: string | null } | null
): TwoCycleSubmissionBounds {
  const todayStr = getBaghdadDateStr(referenceDate);
  let activeCycle = getActiveTIUPayrollCycle(todayStr);

  if (overrideActiveStartEnd?.startDate && overrideActiveStartEnd?.endDate) {
    const oStart = normalizeToBaghdadDateOnly(overrideActiveStartEnd.startDate);
    const oEnd = normalizeToBaghdadDateOnly(overrideActiveStartEnd.endDate);
    if (oStart && oEnd && (oStart !== activeCycle.startDate || oEnd !== activeCycle.endDate)) {
      const refCycle = getTIUPayrollCycleForDate(oEnd);
      activeCycle = {
        ...refCycle,
        startDate: oStart,
        endDate: oEnd,
        rangeLabel: formatTIUCycleDateRange(oStart, oEnd) || refCycle.rangeLabel,
        label: overrideActiveStartEnd.label || `Active Cycle: ${formatTIUCycleDateRange(oStart, oEnd)}`,
      };
    }
  }

  const prevDt = new Date(activeCycle.year, activeCycle.monthIndex - 1, 1, 12, 0, 0);
  const previousCycle = getTIUPayrollCycleForMonth(prevDt.getFullYear(), prevDt.getMonth());

  return {
    minDate: previousCycle.startDate,
    maxDate: todayStr,
    todayStr,
    activeCycle,
    previousCycle,
  };
}

/**
 * Computes active-cycle submission date bounds in Asia/Baghdad.
 * On Fri/Sat gaps prior to Sunday start, maxSelectableDate < startDate (no selectable dates until Sunday opens).
 */
export function getActiveCycleSubmissionBounds(
  referenceDate?: Date | string | null
): ActiveCycleSubmissionBounds {
  const todayStr = getBaghdadDateStr(referenceDate);
  const activeCycle = getActiveTIUPayrollCycle(todayStr);
  const maxSelectableDate = todayStr < activeCycle.endDate ? todayStr : activeCycle.endDate;

  return {
    startDate: activeCycle.startDate,
    endDate: activeCycle.endDate,
    maxSelectableDate,
    todayStr,
    label: activeCycle.label,
    rangeLabel: activeCycle.rangeLabel,
  };
}

export const PENDING_APPROVAL_STATUSES = [
  'PENDING',
  'PENDING_DEAN',
  'PENDING_HOD_APPROVAL',
  'PENDING_COORDINATOR',
] as const;

export function isPendingApprovalStatus(status?: string | null): boolean {
  const norm = String(status || '').trim().toUpperCase();
  return (PENDING_APPROVAL_STATUSES as readonly string[]).includes(norm);
}

export interface ClaimBillingCycleLike {
  id?: string | null;
  status?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  cycle_name?: string | null;
}

export interface ClaimExpirationInput {
  status?: string | null;
  date?: string | null;
  billing_cycle?: ClaimBillingCycleLike | ClaimBillingCycleLike[] | null;
}

/**
 * Pending claims never auto-expire when a billing cycle ends under the two-date payroll architecture.
 * Retained as a no-op helper for backward compatibility.
 */
export function isClaimCycleExpired(
  _claim: ClaimExpirationInput | null | undefined,
  _referenceDate?: Date | string | null
): boolean {
  return false;
}

export function resolveEffectiveStatus(
  claim: ClaimExpirationInput | null | undefined,
  _referenceDate?: Date | string | null
): string {
  if (!claim) return '';
  return String(claim.status || '').trim().toUpperCase();
}

/**
 * @deprecated Retained until M2 removes preset cards from CycleSettingsModal.
 * Dynamically computes the 3 TIU cycle preset boxes [Previous, Current, Next]
 * centered around the active payroll cycle month for the given reference date.
 */
export function getTIUPayrollCyclePresets(referenceDate?: Date | string | null): TIUPayrollPresetBox[] {
  const { year, monthIndex } = getActiveTIUYearMonth(referenceDate);

  const offsets: Array<{ offset: number; badge: 'Previous' | 'Current' | 'Next'; isCurrent: boolean }> = [
    { offset: -1, badge: 'Previous', isCurrent: false },
    { offset: 0, badge: 'Current', isCurrent: true },
    { offset: 1, badge: 'Next', isCurrent: false },
  ];

  return offsets.map(({ offset, badge, isCurrent }) => {
    const targetDt = new Date(year, monthIndex + offset, 1, 12, 0, 0);
    const targetY = targetDt.getFullYear();
    const targetM = targetDt.getMonth();

    const cycle = getTIUPayrollCycleForMonth(targetY, targetM);
    const name = `${MONTH_SHORT_NAMES[targetM]} ${targetY}`;

    // Compute friendly dateRange e.g. "Nov 1 – Nov 26" or "Nov 29 – Dec 31"
    const [, sm, sd] = cycle.startDate.split('-').map(Number);
    const [, em, ed] = cycle.endDate.split('-').map(Number);
    const sName = MONTH_SHORT_NAMES[sm - 1];
    const eName = MONTH_SHORT_NAMES[em - 1];
    const dateRange = `${sName} ${sd} – ${eName} ${ed}`;

    return {
      id: `cycle-${targetY}-${targetM}`,
      name,
      badge,
      dateRange,
      startDate: cycle.startDate,
      endDate: cycle.endDate,
      weeksCount: cycle.weeksCount,
      isCurrent,
      cycleName: cycle.label,
      year: targetY,
      monthIndex: targetM,
    };
  });
}
