'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import { createClient } from '@/lib/supabase/client';
import {
  Clock,
  Coins,
  ShieldCheck,
  Building2,
  Printer,
  Search,
  SlidersHorizontal,
  GraduationCap,
  BookOpen,
  Users,
  AlertTriangle,
  ShieldAlert,
  Lock,
  Layers,
  ChevronDown,
  ChevronRight,
  X,
  FileSpreadsheet,
  Award,
  Check,
  Calendar,
} from 'lucide-react';
import { getActiveTIUPayrollCycle, getPreviousTIUPayrollCycle } from '@/lib/utils';
import { formatSplitCashPayout } from '@/lib/utils/currency';

interface Kpis {
  totalApprovedHours: number;
  theoreticalHours: number;
  practicalHours: number;
  totalCostIQD: number;
  totalCostUSD: number;
  paidCostIQD: number;
  unpaidApprovedCostIQD: number;
  exchangeRatePerUSD: number;
  exchangeRateRaw: number;
  iqdPerUsd?: number;
  iqdPer100Usd?: number;
  baseCurrency?: string;
  statusCounts: {
    pending: number;
    approved: number;
    rejected: number;
    paid: number;
    total: number;
  };
  overCapCount: number;
  approvalRatePercent: number;
  topDepartment: {
    name: string;
    totalCostIQD: number;
    hoursSharePercent: number;
  };
}

interface DepartmentBreakdown {
  departmentId: string;
  departmentName: string;
  facultyName: string;
  claimsCount: number;
  teacherCount: number;
  theoreticalHours: number;
  practicalHours: number;
  totalHours: number;
  overCapCount: number;
  totalCostIQD: number;
  totalCostUSD: number;
  budgetSharePercent: number;
}

interface RankBreakdown {
  academicTitle: string;
  hourlyRateIQD: number;
  hourlyRateUSD: number;
  teacherCount: number;
  totalHours: number;
  totalCostIQD: number;
  sharePercent: number;
}

interface WeeklyBucketCourse {
  code: string;
  name?: string;
  activity?: string;
  hours: number;
  date: string;
  sessionType?: string;
  isSpecial?: boolean;
}

interface WeeklyBucket {
  weekIndex: number;
  weekNumber: string;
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
  courses: WeeklyBucketCourse[];
}

interface TeacherBreakdown {
  id: string;
  name: string;
  email: string;
  department: string;
  academicTitle: string;
  hourlyRateIQD: number;
  maxWeeklyHours: number;
  approvedHours: number;
  rejectedCount: number;
  overCapCount: number;
  totalEarnedIQD: number;
  totalEarnedUSD?: number;
  totalOverCapHours: number;
  overCapWeeksCount: number;
  weeklyBreakdown: WeeklyBucket[];
}

interface CourseBreakdown {
  courseCode: string;
  courseName: string;
  department: string;
  stage: string;
  sessionsCount: number;
  theoreticalHours: number;
  practicalHours: number;
  totalHours: number;
  totalCostIQD: number;
}

interface DepartmentItem {
  id: string;
  name: string;
  code: string;
  facultyName: string;
  isAcademic: boolean;
}

interface ReportsData {
  kpis: Kpis;
  iqdPerUsd?: number;
  iqdPer100Usd?: number;
  baseCurrency?: string;
  currencyInfo?: {
    baseCurrency: string;
    iqdPerUsd: number;
    iqdPer100Usd: number;
    rawExchangeRate: number;
    iqdCashRoundingStep: number;
  };
  breakdowns: {
    byDepartment: DepartmentBreakdown[];
    byAcademicRank: RankBreakdown[];
    byTeacher: TeacherBreakdown[];
    byCourse: CourseBreakdown[];
  };
  departments: DepartmentItem[];
  periodInfo: {
    selectedPeriod: string;
    cycleName: string;
    cycleStartDate: string;
    cycleEndDate: string;
    previousCycleLabel?: string;
    previousCycleStart?: string;
    previousCycleEnd?: string;
    previousMonthLabel?: string;
    previousMonthStart?: string;
    previousMonthEnd?: string;
  };
  userRole: string;
  isScopedToDept: boolean;
}

type TabType = 'departments' | 'faculty' | 'courses';
type PeriodType = 'all' | 'active_cycle' | 'previous_month';

const TIU_LOGO_URL =
  'https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w';

export default function ReportsPage() {
  const { user, role, isSuperAdmin, hasPermission, activeViewLabel } = useSession();
  const activeRole = role || 'TEACHER';

  // Security check: Super Admin, IT Admin, Coordinator, Accountant, HoD (including Dual Dean+HoD) or can_export_payroll
  const isAuthorized =
    isSuperAdmin ||
    activeRole === 'SUPER_ADMIN' ||
    activeRole === 'IT_ADMIN' ||
    activeRole === 'COORDINATOR' ||
    activeRole === 'ACCOUNTANT' ||
    activeRole === 'HOD' ||
    (Array.isArray(user?.roles) && user.roles.includes('HOD')) ||
    hasPermission?.('can_export_payroll') ||
    user?.custom_permissions?.['can_export_payroll'] === true ||
    user?.custom_permissions?.['can_view_reports'] === true;

  // 1. Consolidated Period States (All Time | Active Cycle | Previous Cycle)
  const [period, setPeriod] = useState<PeriodType>('all');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTab, setActiveTab] = useState<TabType>('departments');
  const [expandedTeacherId, setExpandedTeacherId] = useState<string | null>(null);

  // Custom Department Dropdown state
  const [isDeptDropdownOpen, setIsDeptDropdownOpen] = useState<boolean>(false);
  const [deptSearchText, setDeptSearchText] = useState<string>('');
  const deptDropdownRef = useRef<HTMLDivElement>(null);

  // Loading & Data States
  const [loading, setLoading] = useState<boolean>(true);
  const [data, setData] = useState<ReportsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Debounced search ref
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Close department dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (deptDropdownRef.current && !deptDropdownRef.current.contains(event.target as Node)) {
        setIsDeptDropdownOpen(false);
      }
    }
    if (isDeptDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isDeptDropdownOpen]);

  const fetchReportsData = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setLoading(true);
        setError(null);

        const params = new URLSearchParams();
        if (period) params.set('period', period);
        if (selectedDepartment && selectedDepartment !== 'all') params.set('department', selectedDepartment);
        if (searchQuery.trim()) params.set('search', searchQuery.trim());

        const res = await fetch(`/api/admin/reports?${params.toString()}`, { cache: 'no-store' });
        const json = await res.json();

        if (json.success && json.data) {
          setData(json.data);
        } else {
          setError(json.error || 'Failed to load report data');
        }
      } catch (err: unknown) {
        console.error('[ReportsPage] Fetch error:', err);
        setError(err instanceof Error ? err.message : 'An error occurred while fetching reports');
      } finally {
        setLoading(false);
      }
    },
    [period, selectedDepartment, searchQuery]
  );

  // Initial and reactive fetch
  useEffect(() => {
    if (!isAuthorized) return;
    fetchReportsData();
  }, [isAuthorized, period, selectedDepartment, fetchReportsData]);

  // Debounced search trigger
  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      fetchReportsData(true);
    }, 350);
  };

  // Realtime subscription: silently refresh when timesheets, rates, or settings change
  useEffect(() => {
    if (!isAuthorized) return;
    const supabase = createClient();

    const channel = supabase
      .channel('reports_realtime_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'timesheets' }, () => {
        fetchReportsData(true);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'academic_rates' }, () => {
        fetchReportsData(true);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_settings' }, () => {
        fetchReportsData(true);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payroll_settings' }, () => {
        fetchReportsData(true);
      })
      .subscribe();

    const handleLocalCurrencyChange = () => {
      fetchReportsData(true);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('tius_currency_settings_updated', handleLocalCurrencyChange);
    }

    return () => {
      supabase.removeChannel(channel);
      if (typeof window !== 'undefined') {
        window.removeEventListener('tius_currency_settings_updated', handleLocalCurrencyChange);
      }
    };
  }, [isAuthorized, fetchReportsData]);

  // Filtered department lists for custom popover
  const { academicDepartments, adminUnits } = useMemo(() => {
    const all = data?.departments || [];
    const q = deptSearchText.trim().toLowerCase();

    const academic = all.filter((d) => d.isAcademic && (!q || d.name.toLowerCase().includes(q) || d.facultyName.toLowerCase().includes(q)));
    const admin = all.filter((d) => !d.isAcademic && (!q || d.name.toLowerCase().includes(q) || d.facultyName.toLowerCase().includes(q)));

    return { academicDepartments: academic, adminUnits: admin };
  }, [data?.departments, deptSearchText]);

  // Selected department label helper
  const selectedDepartmentLabel = useMemo(() => {
    if (selectedDepartment === 'all') return 'All Departments';
    return selectedDepartment;
  }, [selectedDepartment]);

  // Period label helper
  const periodDisplayInfo = useMemo(() => {
    const activeFallback = getActiveTIUPayrollCycle(new Date());
    if (period === 'active_cycle') {
      const cName = data?.periodInfo?.cycleName || activeFallback.label;
      const cStart = data?.periodInfo?.cycleStartDate || activeFallback.startDate;
      const cEnd = data?.periodInfo?.cycleEndDate || activeFallback.endDate;
      return {
        badge: 'Active Cycle',
        dateRange: `${cName} (${cStart} → ${cEnd})`,
      };
    }
    if (period === 'previous_month') {
      const prevFallback = getPreviousTIUPayrollCycle(activeFallback.startDate);
      const pLabel = data?.periodInfo?.previousCycleLabel || data?.periodInfo?.previousMonthLabel || prevFallback.label;
      const pStart = data?.periodInfo?.previousCycleStart || data?.periodInfo?.previousMonthStart || prevFallback.startDate;
      const pEnd = data?.periodInfo?.previousCycleEnd || data?.periodInfo?.previousMonthEnd || prevFallback.endDate;
      return {
        badge: 'Previous Cycle',
        dateRange: `${pLabel} (${pStart} → ${pEnd})`,
      };
    }
    return {
      badge: 'All Time',
      dateRange: 'All Historical Academic Records (Cumulative)',
    };
  }, [period, data?.periodInfo]);

  // CSV Export
  const handleExportCSV = () => {
    if (!data) return;
    const nowStr = new Date().toISOString().split('T')[0];
    const filename = `TIU_Analytics_Report_${activeTab.toUpperCase()}_${nowStr}.csv`;
    let csvContent = '';

    if (activeTab === 'departments') {
      csvContent = [
        [
          'Department',
          'Faculty',
          'Claims Count',
          'Teachers Count',
          'Theoretical Hours',
          'Practical Hours',
          'Total Hours',
          'Over-Cap Requests',
          'Total Cost (IQD)',
          'Total Cost (USD)',
          'Budget Share %',
        ],
        ...data.breakdowns.byDepartment.map((d) => [
          `"${(d.departmentName || '').replace(/"/g, '""')}"`,
          `"${(d.facultyName || '').replace(/"/g, '""')}"`,
          d.claimsCount,
          d.teacherCount,
          d.theoreticalHours,
          d.practicalHours,
          d.totalHours,
          d.overCapCount,
          d.totalCostIQD,
          d.totalCostUSD,
          `"${d.budgetSharePercent}%"`,
        ]),
      ]
        .map((e) => e.join(','))
        .join('\n');
    } else if (activeTab === 'faculty') {
      csvContent = [
        [
          'Staff Member',
          'Email',
          'Department',
          'Academic Title',
          'Hourly Rate (IQD)',
          'Weekly Cap (hrs)',
          'Weekly Distribution',
          'Approved Hours',
          'Over-Cap Hours',
          'Over-Cap Weeks',
          'Rejected Claims',
          'Total Payout (IQD)',
        ],
        ...data.breakdowns.byTeacher.map((t) => [
          `"${(t.name || '').replace(/"/g, '""')}"`,
          `"${(t.email || '').replace(/"/g, '""')}"`,
          `"${(t.department || '').replace(/"/g, '""')}"`,
          `"${(t.academicTitle || '').replace(/"/g, '""')}"`,
          t.hourlyRateIQD,
          t.maxWeeklyHours,
          `"${(t.weeklyBreakdown || []).map((w) => `${w.weekNumber}: ${w.approvedHours}h`).join(' | ')}"`,
          t.approvedHours,
          t.totalOverCapHours || 0,
          t.overCapWeeksCount || 0,
          t.rejectedCount,
          t.totalEarnedIQD,
        ]),
      ]
        .map((e) => e.join(','))
        .join('\n');
    } else if (activeTab === 'courses') {
      csvContent = [
        [
          'Course Code',
          'Course Name',
          'Department',
          'Stage',
          'Sessions Count',
          'Theoretical Hours',
          'Practical Hours',
          'Total Hours',
          'Total Cost (IQD)',
        ],
        ...data.breakdowns.byCourse.map((c) => [
          `"${(c.courseCode || '').replace(/"/g, '""')}"`,
          `"${(c.courseName || '').replace(/"/g, '""')}"`,
          `"${(c.department || '').replace(/"/g, '""')}"`,
          `"${(c.stage || '').replace(/"/g, '""')}"`,
          c.sessionsCount,
          c.theoreticalHours,
          c.practicalHours,
          c.totalHours,
          c.totalCostIQD,
        ]),
      ]
        .map((e) => e.join(','))
        .join('\n');
    }

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Dedicated Government-Grade Print Window Handler (100% Reliable across all browsers with zero blank pages)
  const handlePrintOfficialReport = () => {
    if (!data) return;

    const printWin = window.open('', '_blank', 'width=1100,height=850');
    if (!printWin) {
      window.print();
      return;
    }

    const kpis = data.kpis;
    const depts = data.breakdowns.byDepartment || [];
    const teachers = data.breakdowns.byTeacher || [];
    const courses = data.breakdowns.byCourse || [];

    // Grand totals for departments
    const deptTotals = depts.reduce(
      (acc, d) => {
        acc.claims += d.claimsCount;
        acc.theo += d.theoreticalHours;
        acc.prac += d.practicalHours;
        acc.hours += d.totalHours;
        acc.overCap += d.overCapCount;
        acc.costIQD += d.totalCostIQD;
        acc.costUSD += d.totalCostUSD;
        return acc;
      },
      { claims: 0, theo: 0, prac: 0, hours: 0, overCap: 0, costIQD: 0, costUSD: 0 }
    );

    // Total for teachers
    const teacherTotals = teachers.reduce(
      (acc, t) => {
        acc.hours += t.approvedHours;
        acc.payout += t.totalEarnedIQD;
        return acc;
      },
      { hours: 0, payout: 0 }
    );

    const year = new Date().getFullYear();
    const seq = Math.floor(1000 + Math.random() * 9000);
    const refNumber = `TIU-FIN-${year}-${seq}`;
    const issueDate = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

    const iqdPer100 = data.iqdPer100Usd || kpis.iqdPer100Usd || kpis.exchangeRateRaw || 155000;
    const iqdPer1 = data.iqdPerUsd || kpis.iqdPerUsd || kpis.exchangeRatePerUSD || 1550;
    const preparedByName = user?.name || 'System Administration';
    const preparedByRole = user?.role ? user.role.replace(/_/g, ' ') : 'Central Administration';

    const htmlContent = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>TIU Payroll &amp; Extra Hours Report</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0mm !important; /* Forces Chrome/Edge to completely hide top date/title and bottom "about:blank 1/2" */
    }
    html, body {
      width: 210mm;
      min-height: 297mm;
      margin: 0 !important;
      padding: 8mm 10mm !important; /* Clean compact internal A4 margin */
      box-sizing: border-box;
      background: #ffffff !important;
      color: #0f172a !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      font-size: 8.5px;
    }
    * {
      box-sizing: border-box;
    }
    .header-container {
      border-bottom: 2px solid #700c2f;
      padding-bottom: 8px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .header-left {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .tiu-logo {
      width: 44px;
      height: 44px;
      object-fit: contain;
      border-radius: 4px;
      flex-shrink: 0;
    }
    .tiu-title {
      font-size: 14px;
      font-weight: 800;
      color: #700c2f;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      line-height: 1.15;
    }
    .tiu-sub1 {
      font-size: 10px;
      color: #334155;
      font-weight: 500;
      line-height: 1.25;
      margin-top: 1px;
    }
    .tiu-sub2 {
      font-size: 11px;
      color: #0f172a;
      font-weight: 700;
      line-height: 1.25;
      margin-top: 1px;
    }
    .meta-table {
      border-collapse: collapse;
      font-size: 8.5px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
    }
    .meta-table td {
      padding: 2px 6px;
      border-bottom: 1px solid #e2e8f0;
    }
    .meta-table tr:last-child td {
      border-bottom: none;
    }
    .meta-label {
      font-weight: 700;
      color: #475569;
      border-right: 1px solid #cbd5e1;
      white-space: nowrap;
    }
    .meta-val {
      color: #0f172a;
      font-weight: 600;
    }
    .section-bar {
      font-size: 9px;
      font-weight: 800;
      background: #700c2f;
      color: #ffffff;
      padding: 3px 6px;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      margin-top: 8px;
      margin-bottom: 4px;
      border-radius: 2px;
    }
    .kpi-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5px;
      margin-bottom: 6px;
      table-layout: auto;
    }
    .kpi-table td {
      border: 1px solid #cbd5e1;
      padding: 3.5px 5px;
      background: #f8fafc;
    }
    .kpi-label {
      font-size: 7.5px;
      font-weight: 700;
      color: #64748b;
      text-transform: uppercase;
      display: block;
      margin-bottom: 1px;
    }
    .kpi-val {
      font-size: 10.5px;
      font-weight: 800;
      color: #0f172a;
    }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5px;
      margin-bottom: 6px;
      table-layout: auto;
    }
    .data-table th, .data-table td {
      border: 1px solid #cbd5e1;
      padding: 3.5px 5px;
      white-space: normal;
      word-break: normal;
      line-height: 1.25;
    }
    .data-table th {
      background: #f1f5f9;
      font-weight: 700;
      color: #1e293b;
      text-align: left;
      font-size: 8px;
      text-transform: uppercase;
      letter-spacing: 0.2px;
    }
    .data-table td.num, .data-table th.num {
      text-align: right;
    }
    .data-table td.center, .data-table th.center {
      text-align: center;
    }
    .data-table tr.total-row td {
      font-weight: 800;
      background: #f1f5f9;
      border-top: 1.5px solid #0f172a;
      color: #0f172a;
    }
    .sig-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      page-break-inside: avoid;
      break-inside: avoid;
      margin-top: 10px;
    }
    .sig-table td {
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      padding: 4px 6px;
      text-align: center;
      vertical-align: top;
      height: 52px;
    }
    .sig-role {
      font-size: 8px;
      font-weight: 800;
      text-transform: uppercase;
      color: #475569;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 2px;
      margin-bottom: 18px;
    }
    .sig-name {
      font-size: 8.5px;
      font-weight: 700;
      color: #0f172a;
    }
    .sig-dept {
      font-size: 7px;
      color: #64748b;
    }
  </style>
</head>
<body>

  <!-- Clean Balanced 2-Column TIU Header -->
  <div class="header-container">
    <div class="header-left">
      <img src="${TIU_LOGO_URL}" class="tiu-logo" alt="TIU Crest" />
      <div>
        <div class="tiu-title">Tishk International University</div>
        <div class="tiu-sub1">Sulaimani Campus • Central Finance &amp; Academic Affairs</div>
        <div class="tiu-sub2">Official Extra Hours &amp; Remuneration Audit Schedule</div>
      </div>
    </div>
    <div>
      <table class="meta-table">
        <tr>
          <td class="meta-label">Ref No:</td>
          <td class="meta-val" style="font-family: monospace;">${refNumber}</td>
        </tr>
        <tr>
          <td class="meta-label">Issue Date:</td>
          <td class="meta-val">${issueDate}</td>
        </tr>
        <tr>
          <td class="meta-label">Period Scope:</td>
          <td class="meta-val">${periodDisplayInfo.badge} (${periodDisplayInfo.dateRange})</td>
        </tr>
        <tr>
          <td class="meta-label">Department Scope:</td>
          <td class="meta-val">${selectedDepartmentLabel}</td>
        </tr>
        <tr>
          <td class="meta-label">Exchange Rate:</td>
          <td class="meta-val">${Number(iqdPer100).toLocaleString()} IQD / $100 USD (${Number(iqdPer1).toLocaleString()} IQD/$1)</td>
        </tr>
      </table>
    </div>
  </div>

  <!-- SECTION I: Executive Summary -->
  <div class="section-bar">Section I: Executive Financial &amp; Workload Summary</div>
  <table class="kpi-table">
    <tr>
      <td style="width: 25%;">
        <span class="kpi-label">Total Approved Hours</span>
        <span class="kpi-val">${kpis.totalApprovedHours.toFixed(1)} hrs</span>
        <div style="font-size: 7.5px; color: #64748b; margin-top: 1px;">Theo: ${kpis.theoreticalHours.toFixed(1)}h | Prac: ${kpis.practicalHours.toFixed(1)}h</div>
      </td>
      <td style="width: 25%;">
        <span class="kpi-label">Claims Audit Outcome</span>
        <span class="kpi-val">${kpis.approvalRatePercent}% Approved</span>
        <div style="font-size: 7.5px; color: #64748b; margin-top: 1px;">${kpis.statusCounts.approved + kpis.statusCounts.paid} Approved / ${kpis.statusCounts.rejected} Rejected</div>
      </td>
      <td style="width: 25%;">
        <span class="kpi-label">Governance Compliance</span>
        <span class="kpi-val">${kpis.overCapCount} Flagged</span>
        <div style="font-size: 7.5px; color: #64748b; margin-top: 1px;">Over-Cap Exceptions</div>
      </td>
      <td style="width: 25%;">
        <span class="kpi-label">Total Financial Liability</span>
        <span class="kpi-val">IQD ${kpis.totalCostIQD.toLocaleString()}</span>
        <div style="font-size: 7.5px; color: #64748b; margin-top: 1px;">
          ${(() => {
            const isUsd = (data?.baseCurrency || kpis.baseCurrency) === 'USD';
            if (isUsd) {
              const split = formatSplitCashPayout(kpis.totalCostIQD, 'USD', iqdPer100, data?.currencyInfo?.iqdCashRoundingStep || 250);
              return (split.isSplit || split.isOnlyIQD)
                ? `Disbursal: ${split.exactUSDFormatted} USD (${split.formattedDisplay})`
                : `Disbursal: ${split.exactUSDFormatted} USD`;
            }
            return `≈ $${kpis.totalCostUSD.toLocaleString(undefined, { minimumFractionDigits: 2 })} USD`;
          })()}
        </div>
      </td>
    </tr>
    <tr>
      <td colspan="2">
        <span class="kpi-label">Disbursal Payout Status</span>
        <div style="font-size: 8.5px; font-weight: 700; margin-top: 1px;">
          Paid: <span style="color: #047857;">IQD ${kpis.paidCostIQD.toLocaleString()}</span> &nbsp;|&nbsp;
          Pending: <span style="color: #b45309;">IQD ${kpis.unpaidApprovedCostIQD.toLocaleString()}</span>
        </div>
      </td>
      <td colspan="2">
        <span class="kpi-label">Primary Utilizing Academic Unit</span>
        <div style="font-size: 8.5px; font-weight: 700; margin-top: 1px;">
          ${kpis.topDepartment.name} — IQD ${kpis.topDepartment.totalCostIQD.toLocaleString()} (${kpis.topDepartment.hoursSharePercent}% of Total Hours)
        </div>
      </td>
    </tr>
  </table>

  <!-- SECTION II: Departmental Schedule -->
  <div class="section-bar">Section II: Departmental Financial Liability Schedule</div>
  <table class="data-table">
    <thead>
      <tr>
        <th style="width: 20px;" class="center">#</th>
        <th>Department</th>
        <th>Faculty</th>
        <th class="center" style="width: 44px;">Claims</th>
        <th class="num" style="width: 42px;">Theo</th>
        <th class="num" style="width: 42px;">Prac</th>
        <th class="num" style="width: 52px;">Total Hrs</th>
        <th class="center" style="width: 48px;">Over-Cap</th>
        <th class="num" style="width: 88px;">Cost (IQD)</th>
        <th class="num" style="width: 65px;">USD Equiv.</th>
        <th class="num" style="width: 45px;">Share %</th>
      </tr>
    </thead>
    <tbody>
      ${depts
        .map(
          (d, idx) => `
        <tr>
          <td class="center">${idx + 1}</td>
          <td><strong>${d.departmentName}</strong></td>
          <td>${d.facultyName}</td>
          <td class="center">${d.claimsCount}</td>
          <td class="num">${d.theoreticalHours.toFixed(1)}</td>
          <td class="num">${d.practicalHours.toFixed(1)}</td>
          <td class="num"><strong>${d.totalHours.toFixed(1)}</strong></td>
          <td class="center">${d.overCapCount > 0 ? d.overCapCount : '-'}</td>
          <td class="num"><strong>IQD ${d.totalCostIQD.toLocaleString()}</strong></td>
          <td class="num">$${d.totalCostUSD.toFixed(2)}</td>
          <td class="num">${d.budgetSharePercent}%</td>
        </tr>
      `
        )
        .join('')}
      <tr class="total-row">
        <td colspan="3" style="text-align: right;">GRAND TOTAL:</td>
        <td class="center">${deptTotals.claims}</td>
        <td class="num">${deptTotals.theo.toFixed(1)}</td>
        <td class="num">${deptTotals.prac.toFixed(1)}</td>
        <td class="num">${deptTotals.hours.toFixed(1)} hrs</td>
        <td class="center">${deptTotals.overCap}</td>
        <td class="num">IQD ${deptTotals.costIQD.toLocaleString()}</td>
        <td class="num">$${deptTotals.costUSD.toFixed(2)}</td>
        <td class="num">100.0%</td>
      </tr>
    </tbody>
  </table>

  <!-- SECTION III: Individual Faculty Remuneration Ledger -->
  <div class="section-bar">Section III: Individual Faculty Remuneration &amp; Utilization Ledger</div>
  <table class="data-table">
    <thead>
      <tr>
        <th style="width: 18px;" class="center">#</th>
        <th>Staff Member Name</th>
        <th>Academic Rank</th>
        <th>Department</th>
        <th class="center" style="width: 48px;">Weekly Cap</th>
        <th class="center" style="width: 125px;">Weekly Breakdown (W1–W4)</th>
        <th class="num" style="width: 68px;">Rate (IQD)</th>
        <th class="num" style="width: 48px;">Total Hrs</th>
        <th class="num" style="width: 82px;">Cost (IQD)</th>
        <th class="num" style="width: 58px;">USD Equiv.</th>
      </tr>
    </thead>
    <tbody>
      ${teachers
        .map(
          (t, idx) => {
            const usdEquiv = (t as any).totalEarnedUSD || (iqdPer1 > 0 ? t.totalEarnedIQD / iqdPer1 : 0);
            const weeklyPills = (t.weeklyBreakdown || [])
              .map((w: any) => {
                const hDisplay = w.approvedHours % 1 === 0 ? w.approvedHours : w.approvedHours.toFixed(1);
                return `${w.weekNumber}: ${hDisplay}h${w.isOverCap ? '*' : ''}`;
              })
              .join(' | ');

            return `
        <tr>
          <td class="center">${idx + 1}</td>
          <td><strong>${t.name}</strong></td>
          <td>${t.academicTitle}</td>
          <td>${t.department}</td>
          <td class="center">${t.maxWeeklyHours} hrs/wk</td>
          <td class="center" style="font-family: monospace; font-size: 7.5px; white-space: nowrap;">${weeklyPills}</td>
          <td class="num">IQD ${t.hourlyRateIQD.toLocaleString()}</td>
          <td class="num"><strong>${t.approvedHours.toFixed(1)}</strong></td>
          <td class="num"><strong>IQD ${t.totalEarnedIQD.toLocaleString()}</strong></td>
          <td class="num">$${usdEquiv.toFixed(2)}</td>
        </tr>
      `;
          }
        )
        .join('')}
      <tr class="total-row">
        <td colspan="7" style="text-align: right;">TOTAL PAYROLL DISBURSAL:</td>
        <td class="num">${teacherTotals.hours.toFixed(1)} hrs</td>
        <td class="num">IQD ${teacherTotals.payout.toLocaleString()}</td>
        <td class="num">$${(iqdPer1 > 0 ? teacherTotals.payout / iqdPer1 : 0).toFixed(2)}</td>
      </tr>
    </tbody>
  </table>
  <div style="font-size: 7px; color: #64748b; margin-top: 2px; margin-bottom: 6px; font-style: italic;">* Asterisk (*) indicates hours in that specific week exceeded the authorized institutional weekly cap.</div>

  <!-- 4-Column Signature Block -->
  <table class="sig-table">
    <tr>
      <td style="width: 25%;">
        <div class="sig-role">Prepared By: System Administration</div>
        <div class="sig-name">${preparedByName}</div>
        <div class="sig-dept">${preparedByRole}</div>
      </td>
      <td style="width: 25%;">
        <div class="sig-role">Verified By: Academic Coordinator</div>
        <div class="sig-name">Academic Coordinator</div>
        <div class="sig-dept">Academic Affairs Office</div>
      </td>
      <td style="width: 25%;">
        <div class="sig-role">Audited By: Head of Central Finance &amp; Payroll</div>
        <div class="sig-name">Head of Central Finance &amp; Payroll</div>
        <div class="sig-dept">Central Finance &amp; Payroll</div>
      </td>
      <td style="width: 25%;">
        <div class="sig-role">Approved By: University Presidency</div>
        <div class="sig-name">University Presidency / Vice President</div>
        <div class="sig-dept">Tishk International University</div>
      </td>
    </tr>
  </table>

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 250);
    };
  </script>
</body>
</html>
    `;

    printWin.document.open();
    printWin.document.write(htmlContent);
    printWin.document.close();
  };

  // Unauthorized view
  if (role && !isAuthorized) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={activeRole} />
        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={activeViewLabel}
          />
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-800 text-xs font-bold uppercase tracking-wider mb-3 border border-red-200">
                <Lock className="w-3.5 h-3.5 text-[#ba1a1a]" />
                403 Forbidden • Clearance Required
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Reports &amp; Analytics Access Blocked
              </h1>
              <p className="text-sm text-slate-500 max-w-md mx-auto mb-6">
                You do not possess the required clearance to access executive reporting and analytical dashboards.
              </p>
              <Link
                href="/admin/structure"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm"
              >
                Return to Academic Structure
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  const kpis = data?.kpis;
  const breakdowns = data?.breakdowns;

  const deptTotals = useMemo(() => {
    return (breakdowns?.byDepartment || []).reduce(
      (acc, d) => {
        acc.claims += d.claimsCount;
        acc.theo += d.theoreticalHours;
        acc.prac += d.practicalHours;
        acc.hours += d.totalHours;
        acc.overCap += d.overCapCount;
        acc.costIQD += d.totalCostIQD;
        acc.costUSD += d.totalCostUSD;
        return acc;
      },
      { claims: 0, theo: 0, prac: 0, hours: 0, overCap: 0, costIQD: 0, costUSD: 0 }
    );
  }, [breakdowns?.byDepartment]);

  const teacherTotals = useMemo(() => {
    return (breakdowns?.byTeacher || []).reduce(
      (acc, t) => {
        acc.hours += t.approvedHours;
        acc.payout += t.totalEarnedIQD;
        return acc;
      },
      { hours: 0, payout: 0 }
    );
  }, [breakdowns?.byTeacher]);

  const courseTotals = useMemo(() => {
    return (breakdowns?.byCourse || []).reduce(
      (acc, c) => {
        acc.sessions += c.sessionsCount;
        acc.theo += c.theoreticalHours;
        acc.prac += c.practicalHours;
        acc.hours += c.totalHours;
        acc.costIQD += c.totalCostIQD;
        return acc;
      },
      { sessions: 0, theo: 0, prac: 0, hours: 0, costIQD: 0 }
    );
  }, [breakdowns?.byCourse]);

  return (
    <div className="min-h-screen bg-[#f8f9ff] text-slate-800">
      {/* Navigation Sidebar */}
      <div className="print:hidden">
        <Sidebar activeItem="reports" />
      </div>

      {/* Main Container */}
      <div className="portal-content-offset print:pl-0">
        {/* Global Header */}
        <div className="print:hidden">
          <Header
            breadcrumbCategory="Management &amp; System"
            breadcrumbPage="Reports &amp; Analytics"
            activeViewLabel={activeViewLabel}
          />
        </div>

        {/* SCREEN DASHBOARD (Hidden during print) */}
        <main className="w-full pt-20 pb-20 px-3 sm:px-6 lg:px-8 print:hidden">
          <div className="max-w-7xl mx-auto space-y-7">
            {/* Top Title & Header Bar (No manual refresh button) */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-burgundy-50 text-[#540225] border border-burgundy-100 text-xs font-bold uppercase tracking-wider mb-2">
                  <Award className="w-3.5 h-3.5 text-[#540225]" />
                  Executive Audit &amp; Intelligence
                </div>
                <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight">
                  Reports &amp; Analytics
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  University-wide instructional load, academic rates audit, and departmental liability metrics.
                </p>
              </div>

              {/* Action Buttons: Export CSV & Print Official Report */}
              <div className="flex items-center gap-2.5">
                <button
                  onClick={handleExportCSV}
                  disabled={loading || !data}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-emerald-800 text-xs font-bold border border-emerald-200 transition-all shadow-2xs hover:border-emerald-300 disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  Export CSV
                </button>
                <button
                  onClick={handlePrintOfficialReport}
                  disabled={loading || !data}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-white" />
                  Print Official Report
                </button>
              </div>
            </div>

            {/* Filter & Search Bar with Consolidated 3 Periods & Custom Popover Dropdown */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
              <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
                {/* 1. Consolidate Period Filter Buttons (All Time | Active Cycle | Previous Cycle) */}
                <div className="flex items-center flex-wrap gap-1.5 p-1 bg-slate-100/80 rounded-xl border border-slate-200/70">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider px-2 flex items-center gap-1">
                    <SlidersHorizontal className="w-3 h-3 text-slate-400" />
                    Period:
                  </span>
                  {(
                    [
                      { id: 'all', label: 'All Time' },
                      { id: 'active_cycle', label: 'Active Cycle' },
                      { id: 'previous_month', label: 'Previous Cycle' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      onClick={() => setPeriod(p.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        period === p.id
                          ? 'bg-[#540225] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {/* Right controls: Custom Department Popover Dropdown & Search */}
                <div className="flex items-center flex-1 lg:max-w-xl gap-2.5">
                  {/* 2. Custom Popover Department Dropdown */}
                  <div className="relative flex-1" ref={deptDropdownRef}>
                    <button
                      type="button"
                      onClick={() => setIsDeptDropdownOpen(!isDeptDropdownOpen)}
                      className="w-full bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 px-3.5 py-2 rounded-xl shadow-2xs flex items-center justify-between min-w-[240px] text-left transition-all cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0 pr-2">
                        <Building2 className="w-4 h-4 text-[#540225] shrink-0" />
                        <span className="text-xs font-bold text-slate-800 truncate">
                          {selectedDepartmentLabel}
                        </span>
                      </div>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                          isDeptDropdownOpen ? 'rotate-180 text-[#540225]' : ''
                        }`}
                      />
                    </button>

                    {/* Popover Card */}
                    {isDeptDropdownOpen && (
                      <div className="absolute left-0 top-full mt-1.5 w-full min-w-[280px] bg-white border border-slate-200 rounded-xl shadow-xl z-50 p-1.5 max-h-80 overflow-y-auto">
                        {/* Mini-search input */}
                        <div className="p-1.5 border-b border-slate-100 mb-1 sticky top-0 bg-white">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              placeholder="Filter departments..."
                              value={deptSearchText}
                              onChange={(e) => setDeptSearchText(e.target.value)}
                              className="w-full bg-slate-50 hover:bg-slate-100/70 focus:bg-white text-xs pl-7 pr-3 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-[#540225]"
                              onClick={(e) => e.stopPropagation()}
                              autoFocus
                            />
                          </div>
                        </div>

                        {/* All Departments Option */}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDepartment('all');
                            setIsDeptDropdownOpen(false);
                            setDeptSearchText('');
                          }}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-bold transition-colors ${
                            selectedDepartment === 'all'
                              ? 'bg-burgundy-50 text-[#540225]'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Building2 className="w-3.5 h-3.5 text-[#540225]" />
                            All Departments ({data?.departments?.length || 0})
                          </span>
                          {selectedDepartment === 'all' && <Check className="w-3.5 h-3.5 text-[#540225]" />}
                        </button>

                        {/* Academic Departments Section */}
                        {academicDepartments.length > 0 && (
                          <div className="mt-1.5">
                            <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                              <span>Academic Departments</span>
                              <span className="bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded font-mono">
                                {academicDepartments.length}
                              </span>
                            </div>
                            {academicDepartments.map((dept) => (
                              <button
                                key={dept.id}
                                type="button"
                                onClick={() => {
                                  setSelectedDepartment(dept.name);
                                  setIsDeptDropdownOpen(false);
                                  setDeptSearchText('');
                                }}
                                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                                  selectedDepartment === dept.name
                                    ? 'bg-burgundy-50 text-[#540225] font-bold'
                                    : 'text-slate-800 hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0 pr-2">
                                  <div className="truncate">{dept.name}</div>
                                  <div className="text-[10px] text-slate-400 truncate">{dept.facultyName}</div>
                                </div>
                                {selectedDepartment === dept.name && (
                                  <Check className="w-3.5 h-3.5 text-[#540225] shrink-0" />
                                )}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Administrative Units Section */}
                        {adminUnits.length > 0 && (
                          <div className="mt-2 pt-1 border-t border-slate-100">
                            <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                              <span>Administrative Units</span>
                              <span className="bg-slate-100 text-slate-500 px-1.5 py-0.2 rounded font-mono">
                                {adminUnits.length}
                              </span>
                            </div>
                            {adminUnits.map((dept) => (
                              <button
                                key={dept.id}
                                type="button"
                                onClick={() => {
                                  setSelectedDepartment(dept.name);
                                  setIsDeptDropdownOpen(false);
                                  setDeptSearchText('');
                                }}
                                className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs font-medium transition-colors text-left ${
                                  selectedDepartment === dept.name
                                    ? 'bg-burgundy-50 text-[#540225] font-bold'
                                    : 'text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                <span className="truncate">{dept.name}</span>
                                {selectedDepartment === dept.name && (
                                  <Check className="w-3.5 h-3.5 text-[#540225] shrink-0" />
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Search Input */}
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Search faculty, course..."
                      value={searchQuery}
                      onChange={(e) => handleSearchChange(e.target.value)}
                      className="w-full bg-slate-50 hover:bg-slate-100/70 focus:bg-white text-slate-800 text-xs pl-8 pr-8 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#540225]/20 focus:border-[#540225] transition-all"
                    />
                    {searchQuery && (
                      <button
                        onClick={() => handleSearchChange('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Exact date range badge underneath selected period */}
              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span className="font-semibold text-slate-700">Selected Accounting Window:</span>
                  <span className="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-800 font-mono text-[11px] font-semibold border border-slate-200">
                    {periodDisplayInfo.dateRange}
                  </span>
                </div>
                {data?.isScopedToDept && (
                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold border border-amber-200">
                    Scoped to Your Department(s)
                  </span>
                )}
              </div>
            </div>

            {/* Error Banner */}
            {error && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center gap-3 text-red-800 text-xs">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                <span className="font-semibold">{error}</span>
              </div>
            )}

            {/* EXECUTIVE KPI STRIP (4 CARDS) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Approved Extra Hours */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between relative overflow-hidden">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Approved Extra Hours
                    </span>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30]">
                        {loading ? '...' : (kpis?.totalApprovedHours || 0).toFixed(1)}
                      </span>
                      <span className="text-xs font-bold text-slate-400">hrs</span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-burgundy-50 text-[#540225] flex items-center justify-center border border-burgundy-100 shadow-2xs">
                    <Clock className="w-5 h-5 text-[#540225]" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                    Theo: {(kpis?.theoreticalHours || 0).toFixed(1)}h
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">
                    Prac: {(kpis?.practicalHours || 0).toFixed(1)}h
                  </span>
                </div>
              </div>

              {/* Card 2: Total Financial Liability */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between relative overflow-hidden">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Total Financial Liability
                    </span>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="text-xs font-bold text-slate-500">IQD</span>
                      <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30]">
                        {loading ? '...' : (kpis?.totalCostIQD || 0).toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center border border-emerald-100 shadow-2xs">
                    <Coins className="w-5 h-5 text-emerald-700" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {(() => {
                        const isUsd = (data?.baseCurrency || kpis?.baseCurrency) === 'USD';
                        if (isUsd) {
                          const split = formatSplitCashPayout(
                            kpis?.totalCostIQD || 0,
                            'USD',
                            data?.currencyInfo?.rawExchangeRate || kpis?.exchangeRateRaw || 152000,
                            data?.currencyInfo?.iqdCashRoundingStep || 250
                          );
                          return (
                            <span>
                              Disbursal: <strong className="text-slate-800 font-semibold">{split.exactUSDFormatted} USD</strong>
                              {(split.isSplit || split.isOnlyIQD) && (
                                <span className="text-slate-500 ml-1">({split.formattedDisplay})</span>
                              )}
                            </span>
                          );
                        }
                        return <span>≈ ${(kpis?.totalCostUSD || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} USD</span>;
                      })()}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      @ {Number(data?.iqdPerUsd || kpis?.iqdPerUsd || kpis?.exchangeRatePerUSD || 1550).toLocaleString()} IQD/$
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] pt-0.5">
                    <span className="text-emerald-700 font-semibold">
                      Paid: IQD {(kpis?.paidCostIQD || 0).toLocaleString()}
                    </span>
                    <span className="text-amber-700 font-semibold">
                      Pending: IQD {(kpis?.unpaidApprovedCostIQD || 0).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              {/* Card 3: Approval & Compliance Rate */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between relative overflow-hidden">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Approval &amp; Compliance Rate
                    </span>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30]">
                        {loading ? '...' : `${kpis?.approvalRatePercent || 0}%`}
                      </span>
                      <span className="text-xs font-bold text-emerald-600">Approved</span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center border border-blue-100 shadow-2xs">
                    <ShieldCheck className="w-5 h-5 text-blue-700" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 font-medium">
                    {(kpis?.statusCounts.approved || 0) + (kpis?.statusCounts.paid || 0)} Approved • {kpis?.statusCounts.rejected || 0} Rejected
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 text-[10px]">
                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                    {kpis?.overCapCount || 0} Over-Cap
                  </span>
                </div>
              </div>

              {/* Card 4: Top Utilizing Department */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between relative overflow-hidden">
                <div className="flex items-start justify-between mb-3">
                  <div className="min-w-0 pr-2">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Top Utilizing Department
                    </span>
                    <h3 className="font-headline text-lg sm:text-xl font-extrabold text-[#0b1c30] truncate mt-1">
                      {loading ? '...' : kpis?.topDepartment?.name || 'N/A'}
                    </h3>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center border border-purple-100 shadow-2xs shrink-0">
                    <Building2 className="w-5 h-5 text-purple-700" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-700">
                    IQD {(kpis?.topDepartment?.totalCostIQD || 0).toLocaleString()}
                  </span>
                  <span className="inline-flex items-center font-bold text-[#540225] bg-burgundy-50 px-2 py-0.5 rounded border border-burgundy-100 text-[10px]">
                    {kpis?.topDepartment?.hoursSharePercent || 0}% of univ hours
                  </span>
                </div>
              </div>
            </div>

            {/* VISUAL BREAKDOWN PANELS (2-COLUMN GRID) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column (7 cols): Department Expenditure & Load Ranking */}
              <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="font-headline text-base font-extrabold text-[#0b1c30] flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-[#540225]" />
                      Department Expenditure &amp; Load Ranking
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Academic units ordered by cumulative remuneration liability and instructional hours
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-slate-400">
                    {breakdowns?.byDepartment?.length || 0} Active Depts
                  </span>
                </div>

                <div className="space-y-4">
                  {loading ? (
                    <div className="py-12 text-center text-xs text-slate-400">Loading department rankings...</div>
                  ) : !breakdowns?.byDepartment || breakdowns.byDepartment.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400">No departmental data for this period</div>
                  ) : (
                    breakdowns.byDepartment.slice(0, 6).map((dept, index) => (
                      <div key={dept.departmentId} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center font-mono font-bold text-[10px] shrink-0 ${
                                index === 0
                                  ? 'bg-[#540225] text-white'
                                  : index === 1
                                  ? 'bg-slate-700 text-white'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              #{index + 1}
                            </span>
                            <span className="font-bold text-slate-800 truncate">{dept.departmentName}</span>
                            <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                              ({dept.facultyName})
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-xs font-bold text-[#0b1c30]">
                              IQD {dept.totalCostIQD.toLocaleString()}
                            </span>
                            <span className="text-[11px] text-slate-400 font-medium">
                              {dept.totalHours.toFixed(1)} hrs
                            </span>
                            <span className="font-mono text-[11px] font-bold text-[#540225] w-12 text-right">
                              {dept.budgetSharePercent}%
                            </span>
                          </div>
                        </div>
                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-[#700c2f] to-[#540225] rounded-full transition-all duration-500"
                            style={{ width: `${Math.max(dept.budgetSharePercent, 2)}%` }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Right Column (5 cols): Cost by Academic Rank & Lecture Type Split */}
              <div className="lg:col-span-5 space-y-6">
                {/* Upper: Cost by Academic Rank */}
                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h2 className="font-headline text-base font-extrabold text-[#0b1c30] flex items-center gap-2">
                        <GraduationCap className="w-4 h-4 text-[#540225]" />
                        Cost by Academic Rank
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">Budget allocation across academic titles</p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {loading ? (
                      <div className="py-8 text-center text-xs text-slate-400">Loading rank distribution...</div>
                    ) : (
                      (breakdowns?.byAcademicRank || [])
                        .filter((r) => r.totalHours > 0 || r.totalCostIQD > 0)
                        .map((rank) => (
                          <div key={rank.academicTitle} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-700">{rank.academicTitle}</span>
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-mono text-slate-400">
                                  @ IQD {rank.hourlyRateIQD.toLocaleString()}
                                </span>
                                <span className="font-mono font-bold text-slate-900">
                                  IQD {rank.totalCostIQD.toLocaleString()}
                                </span>
                                <span className="font-mono text-[11px] font-bold text-slate-500 w-10 text-right">
                                  {rank.sharePercent}%
                                </span>
                              </div>
                            </div>
                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-slate-700 rounded-full transition-all duration-500"
                                style={{ width: `${Math.max(rank.sharePercent, 3)}%` }}
                              />
                            </div>
                          </div>
                        ))
                    )}
                  </div>
                </div>

                {/* Lower: Lecture Type & Workflow Split */}
                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
                  <div>
                    <h3 className="font-headline text-sm font-extrabold text-[#0b1c30] flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#540225]" />
                      Lecture Type &amp; Workflow Split
                    </h3>
                  </div>

                  <div className="space-y-4 pt-1">
                    {/* Session Type Ratio */}
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-semibold text-slate-600">Lecture Mode Split</span>
                        <div className="flex items-center gap-2 text-[11px] font-mono">
                          <span className="text-indigo-700 font-bold">
                            Theo: {(kpis?.theoreticalHours || 0).toFixed(1)}h (
                            {kpis?.totalApprovedHours
                              ? Math.round((kpis.theoreticalHours / kpis.totalApprovedHours) * 100)
                              : 0}
                            %)
                          </span>
                          <span>•</span>
                          <span className="text-emerald-700 font-bold">
                            Prac: {(kpis?.practicalHours || 0).toFixed(1)}h (
                            {kpis?.totalApprovedHours
                              ? Math.round((kpis.practicalHours / kpis.totalApprovedHours) * 100)
                              : 0}
                            %)
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden flex">
                        <div
                          className="bg-indigo-600 h-full transition-all duration-500"
                          style={{
                            width: `${
                              kpis?.totalApprovedHours
                                ? (kpis.theoreticalHours / kpis.totalApprovedHours) * 100
                                : 50
                            }%`,
                          }}
                        />
                        <div
                          className="bg-emerald-500 h-full transition-all duration-500"
                          style={{
                            width: `${
                              kpis?.totalApprovedHours
                                ? (kpis.practicalHours / kpis.totalApprovedHours) * 100
                                : 50
                            }%`,
                          }}
                        />
                      </div>
                    </div>

                    {/* Claim Outcome Ratio */}
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-semibold text-slate-600">Claims Decision Outcome</span>
                        <div className="flex items-center gap-2 text-[11px] font-mono">
                          <span className="text-emerald-700 font-bold">
                            Approved: {(kpis?.statusCounts.approved || 0) + (kpis?.statusCounts.paid || 0)}
                          </span>
                          <span>•</span>
                          <span className="text-red-700 font-bold">
                            Rejected: {kpis?.statusCounts.rejected || 0}
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden flex">
                        <div
                          className="bg-emerald-600 h-full transition-all duration-500"
                          style={{ width: `${kpis?.approvalRatePercent || 0}%` }}
                        />
                        <div
                          className="bg-red-500 h-full transition-all duration-500"
                          style={{ width: `${100 - (kpis?.approvalRatePercent || 0)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* MULTI-TAB DETAILED ANALYTICAL TABLE */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              {/* Tab Header Navigation */}
              <div className="flex items-center justify-between border-b border-slate-200 px-6 pt-4 pb-0 bg-slate-50/50">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveTab('departments')}
                    className={`inline-flex items-center gap-2 pb-3 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                      activeTab === 'departments'
                        ? 'border-[#540225] text-[#540225]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    Department Financial Summary
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        activeTab === 'departments' ? 'bg-[#540225] text-white' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {breakdowns?.byDepartment?.length || 0}
                    </span>
                  </button>

                  <button
                    onClick={() => setActiveTab('faculty')}
                    className={`inline-flex items-center gap-2 pb-3 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                      activeTab === 'faculty'
                        ? 'border-[#540225] text-[#540225]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Users className="w-4 h-4" />
                    Faculty Utilization &amp; Payouts
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        activeTab === 'faculty' ? 'bg-[#540225] text-white' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {breakdowns?.byTeacher?.length || 0}
                    </span>
                  </button>

                  <button
                    onClick={() => setActiveTab('courses')}
                    className={`inline-flex items-center gap-2 pb-3 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                      activeTab === 'courses'
                        ? 'border-[#540225] text-[#540225]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <BookOpen className="w-4 h-4" />
                    Course &amp; Stage Breakdown
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        activeTab === 'courses' ? 'bg-[#540225] text-white' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {breakdowns?.byCourse?.length || 0}
                    </span>
                  </button>
                </div>
              </div>

              {/* TAB 1: Department Financial Summary */}
              {activeTab === 'departments' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4">Department</th>
                        <th className="py-3 px-4">Faculty</th>
                        <th className="py-3 px-3 text-center">Claims</th>
                        <th className="py-3 px-3 text-center">Theo / Prac</th>
                        <th className="py-3 px-3 text-center">Total Hours</th>
                        <th className="py-3 px-3 text-center">Over-Cap</th>
                        <th className="py-3 px-4 text-right">Total Cost (IQD)</th>
                        <th className="py-3 px-4 text-right">Budget Share %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loading ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center text-slate-400">
                            Loading departmental summaries...
                          </td>
                        </tr>
                      ) : !breakdowns?.byDepartment || breakdowns.byDepartment.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center text-slate-400">
                            No departmental claims found matching criteria.
                          </td>
                        </tr>
                      ) : (
                        breakdowns.byDepartment.map((dept) => (
                          <tr key={dept.departmentId} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3.5 px-4 font-bold text-slate-900 flex items-center gap-2">
                              <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              {dept.departmentName}
                            </td>
                            <td className="py-3.5 px-4 text-slate-500">{dept.facultyName}</td>
                            <td className="py-3.5 px-3 text-center font-mono font-medium text-slate-700">
                              {dept.claimsCount}
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono text-[11px] text-slate-500">
                              <span className="text-indigo-700 font-semibold">{dept.theoreticalHours}h</span> /{' '}
                              <span className="text-emerald-700 font-semibold">{dept.practicalHours}h</span>
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono font-bold text-[#0b1c30]">
                              {dept.totalHours.toFixed(1)} hrs
                            </td>
                            <td className="py-3.5 px-3 text-center">
                              {dept.overCapCount > 0 ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                  {dept.overCapCount}
                                </span>
                              ) : (
                                <span className="text-slate-300 font-mono">-</span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900">
                              IQD {dept.totalCostIQD.toLocaleString()}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-extrabold text-[#540225]">
                              {dept.budgetSharePercent}%
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 2: Faculty Utilization & Payouts */}
              {activeTab === 'faculty' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4">Staff Member</th>
                        <th className="py-3 px-4">Academic Title &amp; Rate</th>
                        <th className="py-3 px-4">Department</th>
                        <th className="py-3 px-3 text-center">Weekly Cap</th>
                        <th className="py-3 px-4 text-center">Weekly Distribution (W1–W4)</th>
                        <th className="py-3 px-3 text-center">Approved Hours</th>
                        <th className="py-3 px-3 text-center">Over-Cap</th>
                        <th className="py-3 px-3 text-center">Rejected</th>
                        <th className="py-3 px-4 text-right">Total Payout (IQD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loading ? (
                        <tr>
                          <td colSpan={9} className="py-12 text-center text-slate-400">
                            Loading faculty payouts...
                          </td>
                        </tr>
                      ) : !breakdowns?.byTeacher || breakdowns.byTeacher.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-12 text-center text-slate-400">
                            No faculty claims recorded.
                          </td>
                        </tr>
                      ) : (
                        breakdowns.byTeacher.map((teacher) => {
                          const isExpanded = expandedTeacherId === teacher.id;
                          const weeks = teacher.weeklyBreakdown || [];

                          return (
                            <React.Fragment key={teacher.id}>
                              <tr
                                onClick={() => setExpandedTeacherId(isExpanded ? null : teacher.id)}
                                className={`hover:bg-slate-50/90 transition-colors cursor-pointer select-none ${
                                  isExpanded ? 'bg-slate-50/70' : ''
                                }`}
                              >
                                <td className="py-3.5 px-4">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`p-1 rounded-md text-slate-400 transition-transform duration-200 ${
                                        isExpanded ? 'rotate-90 text-[#540225] bg-rose-50' : 'hover:text-slate-700'
                                      }`}
                                    >
                                      <ChevronRight className="w-3.5 h-3.5" />
                                    </span>
                                    <div>
                                      <div className="font-bold text-slate-900">{teacher.name}</div>
                                      <div className="text-[11px] text-slate-400 font-mono">{teacher.email}</div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3.5 px-4">
                                  <div className="font-semibold text-slate-800">{teacher.academicTitle}</div>
                                  <div className="text-[11px] font-mono text-slate-400">
                                    IQD {teacher.hourlyRateIQD.toLocaleString()} / hr
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-slate-600 font-medium">{teacher.department}</td>
                                <td className="py-3.5 px-3 text-center font-mono text-slate-500 whitespace-nowrap">
                                  {teacher.maxWeeklyHours} hrs/wk
                                </td>

                                {/* WEEKLY DISTRIBUTION (W1–W4) */}
                                <td className="py-3.5 px-4">
                                  <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                    {weeks.map((w) => {
                                      if (w.approvedHours === 0) {
                                        return (
                                          <span
                                            key={w.weekNumber}
                                            title={`${w.weekNumber} (${w.dateRangeLabel}): 0h submitted`}
                                            className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-400 font-mono text-[11px]"
                                          >
                                            {w.weekNumber}: 0h
                                          </span>
                                        );
                                      }
                                      if (w.approvedHours <= w.weeklyCap) {
                                        const hDisplay = w.approvedHours % 1 === 0 ? w.approvedHours : w.approvedHours.toFixed(1);
                                        return (
                                          <span
                                            key={w.weekNumber}
                                            title={`${w.weekNumber} (${w.dateRangeLabel}): ${w.approvedHours}h / ${w.weeklyCap}h cap`}
                                            className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono text-[11px] font-medium"
                                          >
                                            {w.weekNumber}: {hDisplay}h
                                          </span>
                                        );
                                      }
                                      // Over-cap week
                                      const hDisplay = w.approvedHours % 1 === 0 ? w.approvedHours : w.approvedHours.toFixed(1);
                                      const excessDisplay = w.excessHours % 1 === 0 ? w.excessHours : w.excessHours.toFixed(1);
                                      return (
                                        <span
                                          key={w.weekNumber}
                                          title={`${w.weekNumber} (${w.dateRangeLabel}): ${w.approvedHours}h logged (+${excessDisplay}h over cap)`}
                                          className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 font-mono text-[11px] font-bold"
                                        >
                                          {w.weekNumber}: {hDisplay}h (+{excessDisplay}h)
                                        </span>
                                      );
                                    })}
                                  </div>
                                </td>

                                <td className="py-3.5 px-3 text-center font-mono font-bold text-emerald-700 whitespace-nowrap">
                                  {teacher.approvedHours.toFixed(1)} hrs
                                </td>

                                {/* UPGRADED OVER-CAP COLUMN */}
                                <td className="py-3.5 px-3 text-center">
                                  {teacher.totalOverCapHours > 0 ? (
                                    <div className="inline-flex flex-col items-center">
                                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-300 font-mono text-[11px] font-bold shadow-2xs whitespace-nowrap">
                                        +{teacher.totalOverCapHours.toFixed(1)} hrs
                                      </span>
                                      <span className="text-[10px] text-amber-700 font-medium mt-0.5 whitespace-nowrap">
                                        {teacher.overCapWeeksCount} {teacher.overCapWeeksCount === 1 ? 'wk' : 'wks'} over cap
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-slate-300 font-mono">—</span>
                                  )}
                                </td>

                                <td className="py-3.5 px-3 text-center font-mono text-red-600 font-medium">
                                  {teacher.rejectedCount > 0 ? teacher.rejectedCount : '-'}
                                </td>
                                <td className="py-3.5 px-4 text-right font-mono font-extrabold text-[#540225] whitespace-nowrap">
                                  IQD {teacher.totalEarnedIQD.toLocaleString()}
                                </td>
                              </tr>

                              {/* CLICK-TO-EXPAND WEEKLY DETAIL DRAWER (ACCORDION) */}
                              {isExpanded && (
                                <tr className="bg-slate-50/70 border-b border-slate-200">
                                  <td colSpan={9} className="p-4 pt-1 pb-4">
                                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 border-b border-slate-100 pb-2.5">
                                        <div className="flex items-center gap-2">
                                          <Calendar className="w-4 h-4 text-[#540225]" />
                                          <span className="font-bold text-slate-800 text-xs">
                                            Weekly Teaching Load &amp; Governance Details
                                          </span>
                                          <span className="text-[11px] text-slate-400 font-mono">
                                            ({teacher.name} &bull; Cap: {teacher.maxWeeklyHours} hrs/wk)
                                          </span>
                                        </div>
                                        <div>
                                          {teacher.totalOverCapHours > 0 ? (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 border border-amber-300 font-mono text-[11px] font-bold">
                                              Institutional Over-Cap: +{teacher.totalOverCapHours.toFixed(1)} hrs ({teacher.overCapWeeksCount} {teacher.overCapWeeksCount === 1 ? 'week' : 'weeks'})
                                            </span>
                                          ) : (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[11px] font-semibold">
                                              Full Compliance &bull; Within Cap All Weeks
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      {/* 4-Card Weekly Grid */}
                                      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-${Math.min(Math.max(weeks.length, 1), 5)} gap-3`}>
                                        {weeks.map((w) => {
                                          const hasHours = w.approvedHours > 0;
                                          const uniqueCourseCodes = Array.from(new Set((w.courses || []).map((c) => c.code))).filter(Boolean);

                                          return (
                                            <div
                                              key={w.weekNumber}
                                              className={`rounded-lg border p-3 flex flex-col justify-between transition-all ${
                                                w.isOverCap
                                                  ? 'bg-amber-50/40 border-amber-300 ring-1 ring-amber-300/60 shadow-xs'
                                                  : hasHours
                                                  ? 'bg-white border-emerald-200 shadow-xs'
                                                  : 'bg-slate-50/60 border-slate-200 text-slate-400'
                                              }`}
                                            >
                                              <div>
                                                {/* Header: Week number & dates */}
                                                <div className="flex items-center justify-between mb-1.5">
                                                  <span className="font-bold font-mono text-xs text-slate-900">
                                                    {w.weekNumber}
                                                  </span>
                                                  <span className="text-[10px] font-mono font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                                    {w.dateRangeLabel}
                                                  </span>
                                                </div>

                                                {/* Body: Hours & Regular/Over-Cap math */}
                                                {hasHours ? (
                                                  <div>
                                                    <div className="flex items-baseline gap-1.5">
                                                      <span className={`text-base font-extrabold font-mono ${w.isOverCap ? 'text-amber-900' : 'text-slate-900'}`}>
                                                        {w.approvedHours.toFixed(1)} hrs
                                                      </span>
                                                      <span className="text-[11px] font-mono text-slate-500">
                                                        / {w.weeklyCap.toFixed(1)}h cap
                                                      </span>
                                                    </div>

                                                    <div className="text-[11px] text-slate-700 mt-1.5 font-medium">
                                                      Regular: <span className="font-mono font-bold text-slate-900">{w.regularHours.toFixed(1)}h</span>
                                                      {w.isOverCap && (
                                                        <span className="ml-1 text-amber-800 font-bold">
                                                          | Over-Cap: <span className="font-mono font-bold text-amber-900">+{w.excessHours.toFixed(1)}h</span>
                                                        </span>
                                                      )}
                                                    </div>

                                                    <div className="text-[10.5px] text-slate-500 font-mono mt-0.5">
                                                      Theo: {w.theoHours.toFixed(1)}h &bull; Prac: {w.pracHours.toFixed(1)}h
                                                    </div>
                                                  </div>
                                                ) : (
                                                  <div className="py-2.5">
                                                    <div className="text-sm font-bold font-mono text-slate-400">0.0 hrs</div>
                                                    <div className="text-[11px] text-slate-400 italic mt-0.5">
                                                      No hours submitted
                                                    </div>
                                                  </div>
                                                )}
                                              </div>

                                              {/* Courses Taught Footer */}
                                              {hasHours && uniqueCourseCodes.length > 0 && (
                                                <div className="mt-3 pt-2 border-t border-slate-100">
                                                  <div className="text-[9px] uppercase font-bold tracking-wider text-slate-400 mb-1">
                                                    Courses Taught
                                                  </div>
                                                  <div className="flex flex-wrap gap-1">
                                                    {uniqueCourseCodes.map((code) => (
                                                      <span
                                                        key={code}
                                                        className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 font-mono text-[10px] font-bold"
                                                      >
                                                        {code}
                                                      </span>
                                                    ))}
                                                  </div>
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 3: Course & Stage Breakdown */}
              {activeTab === 'courses' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4">Course Code &amp; Title</th>
                        <th className="py-3 px-4">Department</th>
                        <th className="py-3 px-3 text-center">Stage</th>
                        <th className="py-3 px-3 text-center">Sessions</th>
                        <th className="py-3 px-3 text-center">Theo / Prac</th>
                        <th className="py-3 px-3 text-center">Total Hours</th>
                        <th className="py-3 px-4 text-right">Cost (IQD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loading ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-400">
                            Loading course analytics...
                          </td>
                        </tr>
                      ) : !breakdowns?.byCourse || breakdowns.byCourse.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-400">
                            No courses found for the specified period.
                          </td>
                        </tr>
                      ) : (
                        breakdowns.byCourse.map((course) => (
                          <tr key={course.courseCode} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="inline-block px-1.5 py-0.5 rounded bg-slate-100 font-mono font-bold text-[10px] text-slate-800 border border-slate-200 mr-2">
                                {course.courseCode}
                              </div>
                              <span className="font-bold text-slate-900">{course.courseName}</span>
                            </td>
                            <td className="py-3.5 px-4 text-slate-600">{course.department}</td>
                            <td className="py-3.5 px-3 text-center font-medium text-slate-700">
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold border border-slate-200">
                                {course.stage}
                              </span>
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono font-medium text-slate-700">
                              {course.sessionsCount}
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono text-[11px] text-slate-500">
                              <span className="text-indigo-700 font-semibold">{course.theoreticalHours}h</span> /{' '}
                              <span className="text-emerald-700 font-semibold">{course.practicalHours}h</span>
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono font-bold text-[#0b1c30]">
                              {course.totalHours.toFixed(1)} hrs
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-bold text-[#540225]">
                              IQD {course.totalCostIQD.toLocaleString()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </main>

        {/* 3. DEDICATED IN-PAGE GOVERNMENT-GRADE OFFICIAL REPORT FOR DIRECT CTRL+P */}
        <div className="hidden print:block official-government-report w-full bg-white text-[#0f172a] p-0">
          {/* Header Block: Balanced 2-Column TIU Header */}
          <div className="flex items-center justify-between border-b-2 border-[#700c2f] pb-2 mb-2.5">
            <div className="flex items-center gap-2.5">
              <img src={TIU_LOGO_URL} alt="TIU Crest" className="w-11 h-11 object-contain rounded shrink-0" />
              <div>
                <div className="text-[14px] font-extrabold text-[#700c2f] uppercase tracking-wide leading-tight">
                  Tishk International University
                </div>
                <div className="text-[10px] text-slate-700 font-medium leading-snug mt-0.5">
                  Sulaimani Campus • Central Finance &amp; Academic Affairs
                </div>
                <div className="text-[11px] text-slate-900 font-bold leading-snug mt-0.5">
                  Official Extra Hours &amp; Remuneration Audit Schedule
                </div>
              </div>
            </div>
            <div>
              <table className="border-collapse text-[8.5px] border border-slate-300 bg-slate-50">
                <tbody>
                  <tr className="border-b border-slate-200">
                    <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">Ref No:</td>
                    <td className="py-0.5 px-2 font-mono font-semibold text-slate-900">TIU-FIN-{new Date().getFullYear()}-8492</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">Issue Date:</td>
                    <td className="py-0.5 px-2 font-semibold text-slate-900">{new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">Period Scope:</td>
                    <td className="py-0.5 px-2 font-semibold text-slate-900">{periodDisplayInfo.badge} ({periodDisplayInfo.dateRange})</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">Department Scope:</td>
                    <td className="py-0.5 px-2 font-semibold text-slate-900">{selectedDepartmentLabel}</td>
                  </tr>
                  <tr>
                    <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">Exchange Rate:</td>
                    <td className="py-0.5 px-2 font-semibold text-slate-900">
                      {Number(data?.iqdPer100Usd || data?.kpis?.iqdPer100Usd || data?.kpis?.exchangeRateRaw || 155000).toLocaleString()} IQD / $100 USD ({Number(data?.iqdPerUsd || data?.kpis?.iqdPerUsd || data?.kpis?.exchangeRatePerUSD || 1550).toLocaleString()} IQD/$1)
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Section I: Executive Summary */}
          <div className="bg-[#700c2f] text-white px-2 py-0.5 text-[9px] font-sans font-extrabold uppercase mb-1 rounded-sm tracking-wide">
            Section I: Executive Financial &amp; Workload Summary
          </div>
          <table className="w-full border-collapse border border-slate-300 text-[8.5px] mb-1.5 table-auto">
            <tbody>
              <tr>
                <td className="border border-slate-300 p-1 bg-slate-50 w-1/4">
                  <span className="block text-[7.5px] font-bold text-slate-500 uppercase">Total Approved Hours</span>
                  <span className="text-[10.5px] font-extrabold text-slate-900">{(kpis?.totalApprovedHours || 0).toFixed(1)} hrs</span>
                  <div className="text-[7.5px] text-slate-500">Theo: {(kpis?.theoreticalHours || 0).toFixed(1)}h | Prac: {(kpis?.practicalHours || 0).toFixed(1)}h</div>
                </td>
                <td className="border border-slate-300 p-1 bg-slate-50 w-1/4">
                  <span className="block text-[7.5px] font-bold text-slate-500 uppercase">Claims Audit Outcome</span>
                  <span className="text-[10.5px] font-extrabold text-slate-900">{kpis?.approvalRatePercent || 0}% Approved</span>
                  <div className="text-[7.5px] text-slate-500">{(kpis?.statusCounts.approved || 0) + (kpis?.statusCounts.paid || 0)} Approved / {kpis?.statusCounts.rejected || 0} Rejected</div>
                </td>
                <td className="border border-slate-300 p-1 bg-slate-50 w-1/4">
                  <span className="block text-[7.5px] font-bold text-slate-500 uppercase">Governance Compliance</span>
                  <span className="text-[10.5px] font-extrabold text-slate-900">{kpis?.overCapCount || 0} Flagged</span>
                  <div className="text-[7.5px] text-slate-500">Over-Cap Exceptions</div>
                </td>
                <td className="border border-slate-300 p-1 bg-slate-50 w-1/4">
                  <span className="block text-[7.5px] font-bold text-slate-500 uppercase">Total Financial Liability</span>
                  <span className="text-[10.5px] font-extrabold text-slate-900">IQD {(kpis?.totalCostIQD || 0).toLocaleString()}</span>
                  <div className="text-[7.5px] text-slate-500">
                    {(() => {
                      const isUsd = (data?.baseCurrency || kpis?.baseCurrency) === 'USD';
                      if (isUsd) {
                        const split = formatSplitCashPayout(
                          kpis?.totalCostIQD || 0,
                          'USD',
                          data?.currencyInfo?.rawExchangeRate || kpis?.exchangeRateRaw || 152000,
                          data?.currencyInfo?.iqdCashRoundingStep || 250
                        );
                        return (split.isSplit || split.isOnlyIQD)
                ? `Disbursal: ${split.exactUSDFormatted} USD (${split.formattedDisplay})`
                : `Disbursal: ${split.exactUSDFormatted} USD`;
                      }
                      return `≈ $${(kpis?.totalCostUSD || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} USD`;
                    })()}
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Section II: Departmental Schedule */}
          <div className="bg-[#700c2f] text-white px-2 py-0.5 text-[9px] font-sans font-extrabold uppercase mb-1 rounded-sm tracking-wide">
            Section II: Departmental Financial Liability Schedule
          </div>
          <table className="w-full border-collapse border border-slate-300 text-[8.5px] mb-1.5 table-auto">
            <thead className="bg-slate-100">
              <tr>
                <th className="border border-slate-300 p-1 text-center w-5 text-[8px] font-bold text-slate-700 uppercase">#</th>
                <th className="border border-slate-300 p-1 text-left text-[8px] font-bold text-slate-700 uppercase">Department</th>
                <th className="border border-slate-300 p-1 text-left text-[8px] font-bold text-slate-700 uppercase">Faculty</th>
                <th className="border border-slate-300 p-1 text-center w-11 text-[8px] font-bold text-slate-700 uppercase">Claims</th>
                <th className="border border-slate-300 p-1 text-right w-11 text-[8px] font-bold text-slate-700 uppercase">Theo</th>
                <th className="border border-slate-300 p-1 text-right w-11 text-[8px] font-bold text-slate-700 uppercase">Prac</th>
                <th className="border border-slate-300 p-1 text-right w-13 text-[8px] font-bold text-slate-700 uppercase">Total Hrs</th>
                <th className="border border-slate-300 p-1 text-center w-12 text-[8px] font-bold text-slate-700 uppercase">Over-Cap</th>
                <th className="border border-slate-300 p-1 text-right w-22 text-[8px] font-bold text-slate-700 uppercase">Cost (IQD)</th>
                <th className="border border-slate-300 p-1 text-right w-16 text-[8px] font-bold text-slate-700 uppercase">USD Equiv.</th>
                <th className="border border-slate-300 p-1 text-right w-11 text-[8px] font-bold text-slate-700 uppercase">Share %</th>
              </tr>
            </thead>
            <tbody>
              {(breakdowns?.byDepartment || []).map((d, i) => (
                <tr key={d.departmentId}>
                  <td className="border border-slate-300 p-1 text-center">{i + 1}</td>
                  <td className="border border-slate-300 p-1 font-bold">{d.departmentName}</td>
                  <td className="border border-slate-300 p-1">{d.facultyName}</td>
                  <td className="border border-slate-300 p-1 text-center">{d.claimsCount}</td>
                  <td className="border border-slate-300 p-1 text-right">{d.theoreticalHours.toFixed(1)}</td>
                  <td className="border border-slate-300 p-1 text-right">{d.practicalHours.toFixed(1)}</td>
                  <td className="border border-slate-300 p-1 text-right font-bold">{d.totalHours.toFixed(1)}</td>
                  <td className="border border-slate-300 p-1 text-center">{d.overCapCount > 0 ? d.overCapCount : '-'}</td>
                  <td className="border border-slate-300 p-1 text-right font-bold">IQD {d.totalCostIQD.toLocaleString()}</td>
                  <td className="border border-slate-300 p-1 text-right">${d.totalCostUSD.toFixed(2)}</td>
                  <td className="border border-slate-300 p-1 text-right">{d.budgetSharePercent}%</td>
                </tr>
              ))}
              <tr className="bg-slate-100 font-extrabold border-t-2 border-slate-900">
                <td colSpan={3} className="border border-slate-300 p-1 text-right">GRAND TOTAL:</td>
                <td className="border border-slate-300 p-1 text-center">{deptTotals.claims}</td>
                <td className="border border-slate-300 p-1 text-right">{deptTotals.theo.toFixed(1)}</td>
                <td className="border border-slate-300 p-1 text-right">{deptTotals.prac.toFixed(1)}</td>
                <td className="border border-slate-300 p-1 text-right">{deptTotals.hours.toFixed(1)} hrs</td>
                <td className="border border-slate-300 p-1 text-center">{deptTotals.overCap}</td>
                <td className="border border-slate-300 p-1 text-right">IQD {deptTotals.costIQD.toLocaleString()}</td>
                <td className="border border-slate-300 p-1 text-right">${deptTotals.costUSD.toFixed(2)}</td>
                <td className="border border-slate-300 p-1 text-right">100.0%</td>
              </tr>
            </tbody>
          </table>

          {/* Section III: Individual Faculty Remuneration Ledger */}
          <div className="bg-[#700c2f] text-white px-2 py-0.5 text-[9px] font-sans font-extrabold uppercase mb-1 rounded-sm tracking-wide">
            Section III: Individual Faculty Remuneration &amp; Utilization Ledger
          </div>
          <table className="w-full border-collapse border border-slate-300 text-[8.5px] mb-1 table-auto">
            <thead className="bg-slate-100">
              <tr>
                <th className="border border-slate-300 p-1 text-center w-5 text-[8px] font-bold text-slate-700 uppercase">#</th>
                <th className="border border-slate-300 p-1 text-left text-[8px] font-bold text-slate-700 uppercase">Staff Member Name</th>
                <th className="border border-slate-300 p-1 text-left text-[8px] font-bold text-slate-700 uppercase">Academic Rank</th>
                <th className="border border-slate-300 p-1 text-left text-[8px] font-bold text-slate-700 uppercase">Department</th>
                <th className="border border-slate-300 p-1 text-center w-12 text-[8px] font-bold text-slate-700 uppercase">Weekly Cap</th>
                <th className="border border-slate-300 p-1 text-center w-28 text-[8px] font-bold text-slate-700 uppercase">Weekly Breakdown</th>
                <th className="border border-slate-300 p-1 text-right w-16 text-[8px] font-bold text-slate-700 uppercase">Rate (IQD)</th>
                <th className="border border-slate-300 p-1 text-right w-12 text-[8px] font-bold text-slate-700 uppercase">Total Hrs</th>
                <th className="border border-slate-300 p-1 text-right w-20 text-[8px] font-bold text-slate-700 uppercase">Cost (IQD)</th>
                <th className="border border-slate-300 p-1 text-right w-14 text-[8px] font-bold text-slate-700 uppercase">USD Equiv.</th>
              </tr>
            </thead>
            <tbody>
              {(breakdowns?.byTeacher || []).map((t, i) => {
                const liveRate = Number(data?.iqdPerUsd || kpis?.iqdPerUsd || kpis?.exchangeRatePerUSD || 1550);
                const usdEquiv = (t as any).totalEarnedUSD || (liveRate > 0 ? t.totalEarnedIQD / liveRate : 0);
                const weeklyPills = (t.weeklyBreakdown || [])
                  .map((w: any) => {
                    const hDisplay = w.approvedHours % 1 === 0 ? w.approvedHours : w.approvedHours.toFixed(1);
                    return `${w.weekNumber}: ${hDisplay}h${w.isOverCap ? '*' : ''}`;
                  })
                  .join(' | ');

                return (
                  <tr key={t.id}>
                    <td className="border border-slate-300 p-1 text-center">{i + 1}</td>
                    <td className="border border-slate-300 p-1 font-bold">{t.name}</td>
                    <td className="border border-slate-300 p-1">{t.academicTitle}</td>
                    <td className="border border-slate-300 p-1">{t.department}</td>
                    <td className="border border-slate-300 p-1 text-center">{t.maxWeeklyHours} hrs/wk</td>
                    <td className="border border-slate-300 p-1 text-center font-mono text-[7px] whitespace-nowrap">{weeklyPills}</td>
                    <td className="border border-slate-300 p-1 text-right">IQD {t.hourlyRateIQD.toLocaleString()}</td>
                    <td className="border border-slate-300 p-1 text-right font-bold">{t.approvedHours.toFixed(1)}</td>
                    <td className="border border-slate-300 p-1 text-right font-bold">IQD {t.totalEarnedIQD.toLocaleString()}</td>
                    <td className="border border-slate-300 p-1 text-right">${usdEquiv.toFixed(2)}</td>
                  </tr>
                );
              })}
              <tr className="bg-slate-100 font-extrabold border-t-2 border-slate-900">
                <td colSpan={7} className="border border-slate-300 p-1 text-right">TOTAL PAYROLL DISBURSAL:</td>
                <td className="border border-slate-300 p-1 text-right">{teacherTotals.hours.toFixed(1)} hrs</td>
                <td className="border border-slate-300 p-1 text-right">IQD {teacherTotals.payout.toLocaleString()}</td>
                <td className="border border-slate-300 p-1 text-right">
                  ${(Number(data?.iqdPerUsd || kpis?.iqdPerUsd || kpis?.exchangeRatePerUSD || 1550) > 0 ? teacherTotals.payout / Number(data?.iqdPerUsd || kpis?.iqdPerUsd || kpis?.exchangeRatePerUSD || 1550) : 0).toFixed(2)}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="text-[7px] text-slate-500 mb-2 italic">
            * Asterisk (*) indicates hours in that specific week exceeded the authorized institutional weekly cap.
          </div>

          {/* 5-Column Institutional Signature & Endorsement Block */}
          <table className="w-full border-collapse border border-slate-300 text-[8.5px] page-break-avoid mt-2.5 table-fixed">
            <tbody>
              <tr>
                <td className="border border-slate-300 p-1.5 text-center align-top h-14 w-1/5 bg-slate-50">
                  <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-0.5 mb-3">Prepared By: System Admin</div>
                  <div className="font-bold text-slate-900">{user?.name || 'System Administration'}</div>
                  <div className="text-[7px] text-slate-500">{user?.role ? user.role.replace(/_/g, ' ') : 'Central Administration'}</div>
                </td>
                <td className="border border-slate-300 p-1.5 text-center align-top h-14 w-1/5 bg-slate-50">
                  <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-0.5 mb-3">Stage 1: Faculty Dean</div>
                  <div className="font-bold text-purple-950">Faculty Dean / Acting Dean</div>
                  <div className="text-[7px] text-slate-500">Governing Faculty Deanship</div>
                </td>
                <td className="border border-slate-300 p-1.5 text-center align-top h-14 w-1/5 bg-slate-50">
                  <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-0.5 mb-3">Stage 2: Academic Coordinator</div>
                  <div className="font-bold text-slate-900">Academic Coordinator</div>
                  <div className="text-[7px] text-slate-500">Academic Affairs Office</div>
                </td>
                <td className="border border-slate-300 p-1.5 text-center align-top h-14 w-1/5 bg-slate-50">
                  <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-0.5 mb-3">Audited By: Finance &amp; Payroll</div>
                  <div className="font-bold text-slate-900">Head of Central Finance</div>
                  <div className="text-[7px] text-slate-500">Central Finance &amp; Payroll</div>
                </td>
                <td className="border border-slate-300 p-1.5 text-center align-top h-14 w-1/5 bg-slate-50">
                  <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-0.5 mb-3">Approved By: Presidency</div>
                  <div className="font-bold text-slate-900">University Presidency</div>
                  <div className="text-[7px] text-slate-500">Tishk International University</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
