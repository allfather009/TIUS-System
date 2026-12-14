import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasAnyRole, isHodUser } from '@/lib/utils/roles';
import {
  getTIUPayrollCycleForMonth,
  getPreviousTIUPayrollCycle,
  getActiveTIUPayrollCycle,
  TIUPayrollCycle,
} from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

interface CallerInfo {
  id: string | null;
  role: string;
  name: string;
  email: string | null;
}

function resolveCaller(req: Request): CallerInfo {
  const cookieHeader = req.headers.get('cookie') || '';
  const simMatch = cookieHeader.match(/tius_simulated_user=([^;]+)/);
  if (simMatch) {
    try {
      const raw = simMatch[1];
      const decoded = raw.includes('%') ? decodeURIComponent(raw.replace(/\+/g, ' ')) : raw.replace(/\+/g, ' ');
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name ? parsed.name.replace(/\+/g, ' ') : 'System Admin',
          email: parsed.email || null,
        };
      }
    } catch {}
  }

  const realMatch = cookieHeader.match(/tius_session=([^;]+)/);
  if (realMatch) {
    try {
      const raw = realMatch[1];
      const decoded = raw.includes('%') ? decodeURIComponent(raw.replace(/\+/g, ' ')) : raw.replace(/\+/g, ' ');
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') {
        return {
          id: parsed.id || null,
          role: parsed.role || 'SUPER_ADMIN',
          name: parsed.name ? parsed.name.replace(/\+/g, ' ') : 'System Admin',
          email: parsed.email || null,
        };
      }
    } catch {}
  }

  return { id: null, role: 'SUPER_ADMIN', name: 'System Administrator', email: null };
}

function parseSessionHours(sessionType: string | null | undefined, totalHours: number): { theoretical: number; practical: number } {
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
  const day = dt.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - day, 12, 0, 0);
}

function formatDateISO(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatRangeLabel(sun: Date, sat: Date): string {
  const sunM = sun.toLocaleDateString('en-US', { month: 'short' });
  const satM = sat.toLocaleDateString('en-US', { month: 'short' });
  if (sunM === satM) {
    return `${sunM} ${sun.getDate()} – ${sat.getDate()}`;
  }
  return `${sunM} ${sun.getDate()} – ${satM} ${sat.getDate()}`;
}

function computePeriodWeeks(
  periodParam: string,
  cycleStart: string,
  cycleEnd: string,
  prevCycle: TIUPayrollCycle,
  timesheets: any[]
): Array<{
  weekIndex: number;
  weekNumber: string;
  startDate: string;
  endDate: string;
  workingEndDate?: string;
  dateRangeLabel: string;
}> {
  if (periodParam === 'previous_month' || periodParam === 'previous_cycle') {
    return prevCycle.weeks.map((w) => ({
      weekIndex: w.weekIndex,
      weekNumber: w.weekNumber,
      startDate: w.startDate,
      endDate: w.endDate,
      workingEndDate: w.workingEndDate,
      dateRangeLabel: w.dateRangeLabel,
    }));
  }

  if (periodParam === 'active_cycle') {
    const [sy, sm, sd] = cycleStart.split('-').map(Number);
    const startDt = new Date(sy, sm - 1, sd, 12, 0, 0);
    const [ey, em, ed] = cycleEnd.split('-').map(Number);
    const endDt = new Date(ey, em - 1, ed, 12, 0, 0);

    const firstSunday = getSunday(startDt);
    const lastSunday = getSunday(endDt);

    const weeks = [];
    let curSunday = new Date(firstSunday);
    let idx = 1;
    while (curSunday <= lastSunday) {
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

  // Anchor default end to latest approved date or Nov 1, 2026
  let anchorEnd = new Date(2026, 10, 1, 12, 0, 0);
  const approvedDates = timesheets
    .map((t: any) => t.date || (t.created_at ? t.created_at.split('T')[0] : ''))
    .filter(Boolean)
    .sort();

  if (approvedDates.length > 0) {
    const latestDateStr = approvedDates[approvedDates.length - 1];
    const [ly, lm, ld] = latestDateStr.split('-').map(Number);
    const latestDt = new Date(ly, lm - 1, ld, 12, 0, 0);
    if (latestDt > anchorEnd) anchorEnd = latestDt;
  }

  const endSunday = getSunday(anchorEnd);

  // Check earliest date
  let startSunday = new Date(endSunday.getTime() - 3 * 7 * 86400000); // 4 weeks minimum
  if (approvedDates.length > 0) {
    const earliestDateStr = approvedDates[0];
    const [ey, em, ed] = earliestDateStr.split('-').map(Number);
    const earliestSunday = getSunday(new Date(ey, em - 1, ed, 12, 0, 0));
    if (earliestSunday < startSunday) {
      startSunday = earliestSunday;
    }
  }

  const weeks = [];
  let curSunday = new Date(startSunday);
  let idx = 1;
  while (curSunday <= endSunday) {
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

export async function GET(request: NextRequest) {
  try {
    const caller = resolveCaller(request);
    const searchParams = request.nextUrl.searchParams;

    const periodParam = (searchParams.get('period') || 'all').toLowerCase();
    const departmentParam = (searchParams.get('department') || 'all').trim();
    const searchQuery = (searchParams.get('search') || '').trim().toLowerCase();

    const supabaseAdmin = createAdminClient();

    // 1. Fetch live datasets concurrently
    const [
      { data: timesheetsRaw, error: tsErr },
      { data: usersRaw, error: usersErr },
      { data: ratesRaw, error: ratesErr },
      { data: departmentsRaw, error: deptsErr },
      { data: facultiesRaw, error: facErr },
      { data: coursesRaw, error: coursesErr },
      { data: stagesRaw, error: stagesErr },
      { data: settingsRaw, error: settingsErr },
      { data: payrollRaw, error: payrollErr },
    ] = await Promise.all([
      supabaseAdmin.from('timesheets').select('*').order('date', { ascending: false }),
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

    // 100% Dynamic Exchange Rate from database:
    // If exchange_rate is stored per $100 USD (e.g., 152,000 IQD per $100), iqdPerUsd = 1520 IQD/USD.
    // If stored per $1 USD (e.g., 1520), iqdPer100Usd = 152,000.
    let iqdPerUsd: number;
    let iqdPer100Usd: number;
    if (rawExchangeRate >= 10000) {
      iqdPerUsd = rawExchangeRate / 100;
      iqdPer100Usd = rawExchangeRate;
    } else {
      iqdPerUsd = rawExchangeRate > 0 ? rawExchangeRate : 1520;
      iqdPer100Usd = iqdPerUsd * 100;
    }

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
    const prevCycle = getPreviousTIUPayrollCycle(cycleStart);

    // 2. Pre-build lookup maps
    const rateMap = new Map<string, { rateUSD: number; rateIQD: number; title: string }>();
    (ratesRaw || []).forEach((r) => {
      const titleKey = String(r.title || '').toLowerCase().trim();
      const rateIQD = r.hourly_rate_iqd ? Number(r.hourly_rate_iqd) : (r.hourly_rate ? Math.round(Number(r.hourly_rate) * iqdPerUsd) : 0);
      const rateUSD = Number(r.hourly_rate) || (rateIQD > 0 && iqdPerUsd > 0 ? Math.round((rateIQD / iqdPerUsd) * 100) / 100 : 0);
      rateMap.set(titleKey, { rateUSD, rateIQD, title: r.title });
    });

    const userMap = new Map<string, any>();
    (usersRaw || []).forEach((u) => {
      const titleKey = String(u.academic_title || '').toLowerCase().trim();
      let rateInfo = rateMap.get(titleKey);
      if (!rateInfo && titleKey) {
        for (const [k, v] of rateMap.entries()) {
          if (titleKey.includes(k) || k.includes(titleKey)) {
            rateInfo = v;
            break;
          }
        }
      }
      const userHourlyRateUSD = Number(u.hourly_rate || 0);
      const userHourlyRateIQD = rateInfo?.rateIQD || (userHourlyRateUSD ? Math.round(userHourlyRateUSD * iqdPerUsd) : 20000);
      const resolvedRateUSD = rateInfo?.rateUSD || (userHourlyRateIQD > 0 && iqdPerUsd > 0 ? Math.round((userHourlyRateIQD / iqdPerUsd) * 100) / 100 : userHourlyRateUSD || 13.33);

      userMap.set(u.id, {
        ...u,
        rateUSD: resolvedRateUSD,
        rateIQD: userHourlyRateIQD,
        academicTitleResolved: rateInfo?.title || u.academic_title || 'Lecturer',
      });
    });

    const facultyMap = new Map<string, string>((facultiesRaw || []).map((f) => [f.id, f.name]));
    const deptMap = new Map<string, any>(
      (departmentsRaw || []).map((d) => [
        d.id,
        {
          ...d,
          facultyName: facultyMap.get(d.faculty_id) || 'Faculty of Engineering',
        },
      ])
    );
    const deptByName = new Map<string, any>(
      (departmentsRaw || []).map((d) => [
        d.name.toLowerCase().trim(),
        {
          ...d,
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

    // 3. Role Scoping for HOD (supports dual Dean + HoD users as well)
    const callerUser = caller.id ? userMap.get(caller.id) : null;
    const isGlobalViewer =
      ['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR', 'ACCOUNTANT'].includes(caller.role) ||
      Boolean(callerUser && hasAnyRole(callerUser, ['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR', 'ACCOUNTANT']));
    const isHod = !isGlobalViewer && (caller.role === 'HOD' || Boolean(callerUser && isHodUser(callerUser)));
    let allowedDeptIds = new Set<string>();

    if (isHod && callerUser) {
      if (Array.isArray(callerUser.managed_department_ids)) {
        callerUser.managed_department_ids.forEach((id: string) => allowedDeptIds.add(id));
      }
      if (callerUser.department_id) {
        allowedDeptIds.add(callerUser.department_id);
      }
      (departmentsRaw || []).forEach((d) => {
        if (d.hod_id === caller.id) allowedDeptIds.add(d.id);
      });
    }

    // Available departments list for dropdown
    const NON_ACADEMIC_NAMES = new Set([
      'Human Resources Unit',
      'Dean of Student',
      'Administrative Management Unit',
      'Presidency Offices',
      'Rectorate',
      'Information Technology Services',
    ]);

    const availableDepartments = (departmentsRaw || [])
      .filter((d) => !isHod || allowedDeptIds.size === 0 || allowedDeptIds.has(d.id))
      .map((d) => {
        const facName = facultyMap.get(d.faculty_id) || 'Faculty of Engineering';
        const isAcademic = facName !== 'Administrative Affairs' && !NON_ACADEMIC_NAMES.has(d.name);
        return {
          id: d.id,
          name: d.name,
          code: d.code,
          facultyName: facName,
          isAcademic,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    // 4. Filter timesheets
    const now = new Date();
    const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const thirtyDaysAgoStr = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];

    // Compute previous calendar month (e.g. October 2026 when now is November 2026)
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth(); // 0-indexed
    const prevMonthDate = new Date(currentYear, currentMonth - 1, 1);
    const prevYear = prevMonthDate.getFullYear();
    const prevMonthNum = prevMonthDate.getMonth() + 1;
    const prevMonthStr = `${prevYear}-${String(prevMonthNum).padStart(2, '0')}`;
    const lastDayOfPrevMonth = new Date(prevYear, prevMonthNum, 0).getDate();
    const prevMonthStart = `${prevMonthStr}-01`;
    const prevMonthEnd = `${prevMonthStr}-${String(lastDayOfPrevMonth).padStart(2, '0')}`;
    const prevMonthLabel = prevMonthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    const filteredTimesheets = (timesheetsRaw || []).filter((t) => {
      // Resolve department for this timesheet
      const teacher = userMap.get(t.teacher_id);
      let targetDept = null;
      if (t.department_id && deptMap.has(t.department_id)) {
        targetDept = deptMap.get(t.department_id);
      } else if (t.department && deptByName.has(t.department.toLowerCase().trim())) {
        targetDept = deptByName.get(t.department.toLowerCase().trim());
      } else if (teacher?.department_id && deptMap.has(teacher.department_id)) {
        targetDept = deptMap.get(teacher.department_id);
      } else {
        const teacherDeptStr = Array.isArray(teacher?.department) ? teacher.department[0] : teacher?.department;
        if (teacherDeptStr && deptByName.has(teacherDeptStr.toLowerCase().trim())) {
          targetDept = deptByName.get(teacherDeptStr.toLowerCase().trim());
        }
      }

      const deptId = targetDept?.id || t.department_id || '';
      const deptName = targetDept?.name || t.department || 'General Academic';

      // A. HOD scoping
      if (isHod && allowedDeptIds.size > 0 && !allowedDeptIds.has(deptId)) {
        return false;
      }

      // B. Department filter
      if (departmentParam !== 'all') {
        const matchesId = deptId === departmentParam;
        const matchesName = deptName.toLowerCase() === departmentParam.toLowerCase();
        if (!matchesId && !matchesName) return false;
      }

      // C. Period filter (Strict TIU Institutional Calendar Rules)
      const tDate = t.date || (t.created_at ? t.created_at.split('T')[0] : '');
      const s = String(t.status || '').toUpperCase();
      if (periodParam === 'active_cycle') {
        const inCycle = tDate >= cycleStart && tDate <= cycleEnd && s !== 'PAID';
        if (!inCycle) return false;
      } else if (periodParam === 'previous_month' || periodParam === 'previous_cycle') {
        const inPrevCycle = tDate >= prevCycle.startDate && tDate <= prevCycle.endDate;
        if (!inPrevCycle) return false;
      } else if (periodParam === 'this_month') {
        if (!tDate.startsWith(currentYearMonth)) return false;
      } else if (periodParam === 'last_30_days') {
        if (tDate < thirtyDaysAgoStr) return false;
      }

      // D. Search query filter
      if (searchQuery) {
        const teacherName = (teacher?.name || '').toLowerCase();
        const teacherEmail = (teacher?.email || '').toLowerCase();
        const courseCode = (t.course_code || '').toLowerCase();
        const courseActivity = (t.course_activity || '').toLowerCase();
        const departmentStr = deptName.toLowerCase();

        const match =
          teacherName.includes(searchQuery) ||
          teacherEmail.includes(searchQuery) ||
          courseCode.includes(searchQuery) ||
          courseActivity.includes(searchQuery) ||
          departmentStr.includes(searchQuery);

        if (!match) return false;
      }

      return true;
    });

    // 5. Compute Summary KPIs & Aggregated Breakdowns
    const periodWeeks = computePeriodWeeks(
      periodParam,
      cycleStart,
      cycleEnd,
      prevCycle,
      filteredTimesheets
    );

    let totalApprovedHours = 0;
    let theoreticalHours = 0;
    let practicalHours = 0;
    let totalCostIQD = 0;
    let totalCostUSD = 0;
    let paidCostIQD = 0;
    let unpaidApprovedCostIQD = 0;
    let overCapCount = 0;

    const statusCounts = { pending: 0, approved: 0, rejected: 0, paid: 0, expired: 0, total: 0 };

    // Breakdown maps
    const deptAggs = new Map<string, any>();
    const rankAggs = new Map<string, any>();
    const teacherAggs = new Map<string, any>();
    const courseAggs = new Map<string, any>();

    // Initialize all ranks from academic_rates
    (ratesRaw || []).forEach((r) => {
      const rateIQD = r.hourly_rate_iqd ? Number(r.hourly_rate_iqd) : Math.round(Number(r.hourly_rate) * iqdPerUsd);
      const rateUSD = Number(r.hourly_rate) || (rateIQD > 0 && iqdPerUsd > 0 ? Math.round((rateIQD / iqdPerUsd) * 100) / 100 : 0);
      rankAggs.set(r.title, {
        academicTitle: r.title,
        hourlyRateIQD: rateIQD,
        hourlyRateUSD: rateUSD,
        teacherSet: new Set<string>(),
        totalHours: 0,
        totalCostIQD: 0,
        totalCostUSD: 0,
        sharePercent: 0,
      });
    });

    for (const t of filteredTimesheets) {
      statusCounts.total++;
      const s = String(t.status || '').toUpperCase();
      if (s === 'PAID') statusCounts.paid++;
      else if (s === 'APPROVED') statusCounts.approved++;
      else if (s === 'REJECTED' || s === 'REJECTED_BY_DEAN') statusCounts.rejected++;
      else if (s === 'EXPIRED') statusCounts.expired++;
      else statusCounts.pending++;

      if (s !== 'EXPIRED' && t.is_special_condition) overCapCount++;

      const isApprovedOrPaid = s === 'APPROVED' || s === 'PAID';
      const hours = Number(t.hours || 0);
      const { theoretical, practical } = parseSessionHours(t.session_type, hours);
      const teacher = userMap.get(t.teacher_id);
      const lockedRate = t.locked_rate_iqd != null && Number(t.locked_rate_iqd) > 0 ? Number(t.locked_rate_iqd) : null;
      const rateIQD = lockedRate ?? teacher?.rateIQD ?? 17000;
      const lockedEx = t.locked_exchange_rate != null && Number(t.locked_exchange_rate) > 0 ? Number(t.locked_exchange_rate) : null;
      const effectiveIqdPerUsd = lockedEx ?? iqdPerUsd;
      const rateUSD = lockedRate && lockedEx
        ? Math.round((lockedRate / lockedEx) * 100) / 100
        : (rateIQD > 0 && effectiveIqdPerUsd > 0 ? Math.round((rateIQD / effectiveIqdPerUsd) * 100) / 100 : 11.33);
      const costIQD = isApprovedOrPaid ? hours * rateIQD : 0;
      const costUSD = isApprovedOrPaid && effectiveIqdPerUsd > 0 ? costIQD / effectiveIqdPerUsd : 0;

      if (isApprovedOrPaid) {
        totalApprovedHours += hours;
        theoreticalHours += theoretical;
        practicalHours += practical;
        totalCostIQD += costIQD;
        totalCostUSD += costUSD;

        if (s === 'PAID') {
          paidCostIQD += costIQD;
        } else {
          unpaidApprovedCostIQD += costIQD;
        }
      }

      // Department resolution
      let targetDept = null;
      if (t.department_id && deptMap.has(t.department_id)) {
        targetDept = deptMap.get(t.department_id);
      } else if (t.department && deptByName.has(t.department.toLowerCase().trim())) {
        targetDept = deptByName.get(t.department.toLowerCase().trim());
      } else if (teacher?.department_id && deptMap.has(teacher.department_id)) {
        targetDept = deptMap.get(teacher.department_id);
      } else {
        const teacherDeptStr = Array.isArray(teacher?.department) ? teacher.department[0] : teacher?.department;
        if (teacherDeptStr && deptByName.has(teacherDeptStr.toLowerCase().trim())) {
          targetDept = deptByName.get(teacherDeptStr.toLowerCase().trim());
        }
      }

      const deptId = targetDept?.id || t.department_id || 'general';
      const deptName = targetDept?.name || t.department || 'General Academic';
      const facultyName = targetDept?.facultyName || 'Faculty of Engineering';

      if (!deptAggs.has(deptId)) {
        deptAggs.set(deptId, {
          departmentId: deptId,
          departmentName: deptName,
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
      if (t.is_special_condition) dData.overCapCount++;
      if (isApprovedOrPaid) {
        dData.totalHours += hours;
        dData.theoreticalHours += theoretical;
        dData.practicalHours += practical;
        dData.totalCostIQD += costIQD;
        dData.totalCostUSD += costUSD;
      }

      // Academic Rank breakdown
      const rankTitle = teacher?.academicTitleResolved || 'Lecturer';
      let rankData = rankAggs.get(rankTitle);
      if (!rankData) {
        rankData = {
          academicTitle: rankTitle,
          hourlyRateIQD: rateIQD,
          hourlyRateUSD: rateUSD,
          teacherSet: new Set<string>(),
          totalHours: 0,
          totalCostIQD: 0,
          sharePercent: 0,
        };
        rankAggs.set(rankTitle, rankData);
      }
      if (t.teacher_id) rankData.teacherSet.add(t.teacher_id);
      if (isApprovedOrPaid) {
        rankData.totalHours += hours;
        rankData.totalCostIQD += costIQD;
      }

      // Course metadata lookup
      const rawCode = (t.course_code || '').toUpperCase().trim();
      const cMeta = courseMap.get(rawCode);
      const courseCode = rawCode || (t.course_activity ? t.course_activity.split(':')[0].trim() : 'OTHER');
      const courseName = cMeta?.name || (t.course_activity ? t.course_activity.split('•')[0].trim() : courseCode);
      const courseDept = cMeta?.department || deptName;
      const courseStage = cMeta?.stage || 'Stage 1';

      // Teacher breakdown
      const teacherId = t.teacher_id || 'unknown';
      if (!teacherAggs.has(teacherId)) {
        const teacherCap = teacher?.max_weekly_hours != null ? Number(teacher.max_weekly_hours) : 8.0;
        teacherAggs.set(teacherId, {
          id: teacherId,
          name: teacher?.name || 'Unknown Teacher',
          email: teacher?.email || 'N/A',
          department: deptName,
          academicTitle: rankTitle,
          hourlyRateIQD: rateIQD,
          maxWeeklyHours: teacherCap,
          approvedHours: 0,
          rejectedCount: 0,
          overCapCount: 0,
          totalEarnedIQD: 0,
          weeklyBreakdown: periodWeeks.map((pw) => ({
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
            courses: [] as Array<{
              code: string;
              name?: string;
              activity?: string;
              hours: number;
              date: string;
              sessionType?: string;
              isSpecial?: boolean;
            }>,
          })),
        });
      }
      const tData = teacherAggs.get(teacherId);
      if (s === 'REJECTED') tData.rejectedCount++;
      if (s !== 'EXPIRED' && t.is_special_condition) tData.overCapCount++;
      if (isApprovedOrPaid) {
        tData.approvedHours += hours;
        tData.totalEarnedIQD += costIQD;

        // Record weekly hours
        const tDate = t.date || (t.created_at ? t.created_at.split('T')[0] : '');
        const targetWeek = tData.weeklyBreakdown.find((w: any) => tDate >= w.startDate && tDate <= w.endDate);
        if (targetWeek) {
          targetWeek.approvedHours += hours;
          targetWeek.theoHours += theoretical;
          targetWeek.pracHours += practical;
          targetWeek.courses.push({
            code: courseCode,
            name: courseName,
            activity: t.course_activity || '',
            hours: hours,
            date: tDate,
            sessionType: t.session_type || '',
            isSpecial: !!t.is_special_condition,
          });
        }
      }

      // Course breakdown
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

    // Finalize breakdowns with percentages and sorting
    const byDepartment = Array.from(deptAggs.values())
      .map((d) => ({
        ...d,
        totalCostUSD: iqdPerUsd > 0 ? Math.round((d.totalCostIQD / iqdPerUsd) * 100) / 100 : 0,
        teacherCount: d.teacherSet.size,
        teacherSet: undefined,
        budgetSharePercent: totalCostIQD > 0 ? Math.round((d.totalCostIQD / totalCostIQD) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalCostIQD - a.totalCostIQD);

    const byAcademicRank = Array.from(rankAggs.values())
      .map((r) => ({
        ...r,
        hourlyRateUSD: iqdPerUsd > 0 ? Math.round((r.hourlyRateIQD / iqdPerUsd) * 100) / 100 : r.hourlyRateUSD,
        totalCostUSD: iqdPerUsd > 0 ? Math.round((r.totalCostIQD / iqdPerUsd) * 100) / 100 : 0,
        teacherCount: r.teacherSet.size,
        teacherSet: undefined,
        sharePercent: totalCostIQD > 0 ? Math.round((r.totalCostIQD / totalCostIQD) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalCostIQD - a.totalCostIQD);

    const byTeacher = Array.from(teacherAggs.values())
      .map((t) => {
        let totalOverCapHours = 0;
        let overCapWeeksCount = 0;

        const finalizedWeeks = t.weeklyBreakdown.map((w: any) => {
          const approved = Math.round(w.approvedHours * 10) / 10;
          const theo = Math.round(w.theoHours * 10) / 10;
          const prac = Math.round(w.pracHours * 10) / 10;
          const cap = w.weeklyCap;
          const isOver = approved > cap;
          const excess = isOver ? Math.round((approved - cap) * 10) / 10 : 0;
          const regular = isOver ? cap : approved;

          if (isOver) {
            totalOverCapHours += excess;
            overCapWeeksCount++;
          }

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

        return {
          ...t,
          approvedHours: Math.round(t.approvedHours * 10) / 10,
          totalEarnedUSD: iqdPerUsd > 0 ? Math.round((t.totalEarnedIQD / iqdPerUsd) * 100) / 100 : 0,
          totalOverCapHours: Math.round(totalOverCapHours * 10) / 10,
          overCapWeeksCount,
          weeklyBreakdown: finalizedWeeks,
        };
      })
      .sort((a, b) => b.totalEarnedIQD - a.totalEarnedIQD);

    const byCourse = Array.from(courseAggs.values())
      .map((c) => ({
        ...c,
        totalCostUSD: iqdPerUsd > 0 ? Math.round((c.totalCostIQD / iqdPerUsd) * 100) / 100 : 0,
      }))
      .sort((a, b) => b.totalCostIQD - a.totalCostIQD);

    // Approval rate calculation
    const reviewedTotal = statusCounts.approved + statusCounts.paid + statusCounts.rejected;
    const approvalRatePercent = reviewedTotal > 0
      ? Math.round(((statusCounts.approved + statusCounts.paid) / reviewedTotal) * 1000) / 10
      : 100;

    // Top Department
    const topDept = byDepartment[0] || null;
    const topDepartment = topDept
      ? {
          name: topDept.departmentName,
          totalCostIQD: topDept.totalCostIQD,
          hoursSharePercent: totalApprovedHours > 0 ? Math.round((topDept.totalHours / totalApprovedHours) * 1000) / 10 : 0,
        }
      : {
          name: 'N/A',
          totalCostIQD: 0,
          hoursSharePercent: 0,
        };

    const kpis = {
      totalApprovedHours: Math.round(totalApprovedHours * 10) / 10,
      theoreticalHours: Math.round(theoreticalHours * 10) / 10,
      practicalHours: Math.round(practicalHours * 10) / 10,
      totalCostIQD,
      totalCostUSD: iqdPerUsd > 0 ? Math.round((totalCostIQD / iqdPerUsd) * 100) / 100 : 0,
      paidCostIQD,
      unpaidApprovedCostIQD,
      paidCostUSD: iqdPerUsd > 0 ? Math.round((paidCostIQD / iqdPerUsd) * 100) / 100 : 0,
      unpaidApprovedCostUSD: iqdPerUsd > 0 ? Math.round((unpaidApprovedCostIQD / iqdPerUsd) * 100) / 100 : 0,
      exchangeRatePerUSD: iqdPerUsd,
      exchangeRateRaw: iqdPer100Usd,
      iqdPerUsd,
      iqdPer100Usd,
      baseCurrency,
      statusCounts,
      overCapCount,
      approvalRatePercent,
      topDepartment,
    };

    return NextResponse.json(
      {
        success: true,
        data: {
          kpis,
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
            byDepartment,
            byAcademicRank,
            byTeacher,
            byCourse,
          },
          departments: availableDepartments,
          periodInfo: {
            selectedPeriod: periodParam,
            cycleName,
            cycleStartDate: cycleStart,
            cycleEndDate: cycleEnd,
            previousCycleLabel: prevCycle.label,
            previousCycleStart: prevCycle.startDate,
            previousCycleEnd: prevCycle.endDate,
            previousMonthLabel: prevCycle.label,
            previousMonthStart: prevCycle.startDate,
            previousMonthEnd: prevCycle.endDate,
            periodWeeks: periodWeeks.map((pw) => ({
              weekIndex: pw.weekIndex,
              weekNumber: pw.weekNumber,
              startDate: pw.startDate,
              endDate: pw.endDate,
              workingEndDate: pw.workingEndDate,
              dateRangeLabel: pw.dateRangeLabel,
            })),
          },
          userRole: caller.role,
          isScopedToDept: isHod,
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

