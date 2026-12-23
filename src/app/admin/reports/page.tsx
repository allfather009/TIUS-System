'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import { createClient } from '@/lib/supabase/client';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';
import { useTableSort } from '@/hooks/useTableSort';
import { SortableHeader } from '@/components/ui/SortableHeader';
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
  TrendingUp,
  TrendingDown,
  Minus,
  BarChart3,
  Filter,
} from 'lucide-react';
import { getActiveTIUPayrollCycle, getPreviousTIUPayrollCycle } from '@/lib/utils';
import { formatSplitCashPayout } from '@/lib/utils/currency';

interface PipelineStage {
  count: number;
  hours: number;
  costIQD: number;
}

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
  pipeline?: {
    paid: PipelineStage;
    approvedUnpaid: PipelineStage;
    pending: PipelineStage;
    rejected: PipelineStage;
  };
  overCapCount: number;
  overCapTeachersCount?: number;
  totalOverCapHours?: number;
  approvalRatePercent: number;
  topDepartment: {
    name: string;
    facultyName?: string;
    totalCostIQD: number;
    hoursSharePercent: number;
  };
}

interface CycleComparison {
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
}

interface MonthlyTrendPoint {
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

interface AvailableCycle {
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

interface FacultyItem {
  id: string;
  name: string;
  departmentCount: number;
}

interface DepartmentBreakdown {
  departmentId: string;
  departmentName: string;
  facultyId?: string;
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
  canonicalRateIQD?: number;
  hasMixedRates?: boolean;
  isSnapshottedRate?: boolean;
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
  isPriorCycleCarryover?: boolean;
  courses: WeeklyBucketCourse[];
}

interface TeacherBreakdown {
  id: string;
  name: string;
  email: string;
  department: string;
  facultyName?: string;
  academicTitle: string;
  hourlyRateIQD: number;
  canonicalHourlyRateIQD?: number;
  hasMixedRates?: boolean;
  isSnapshottedRate?: boolean;
  maxWeeklyHours: number;
  approvedHours: number;
  priorCycleCarryoverHours?: number;
  rejectedCount: number;
  overCapCount: number;
  totalEarnedIQD: number;
  totalEarnedUSD?: number;
  totalOverCapHours: number;
  overCapWeeksCount: number;
  peakWeeklyHours?: number;
  peakWeekLabel?: string;
  activeWeeksCount?: number;
  calendarWeeks?: CalendarWeekEntry[];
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
  facultyId: string;
  facultyName: string;
  isAcademic: boolean;
}

interface ReportsData {
  kpis: Kpis;
  cycleComparison?: CycleComparison;
  monthlyTrend?: MonthlyTrendPoint[];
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
    panelDepartments?: DepartmentBreakdown[];
    panelAcademicRanks?: RankBreakdown[];
  };
  faculties: FacultyItem[];
  departments: DepartmentItem[];
  availableCycles: AvailableCycle[];
  periodInfo: {
    selectedPeriod: string;
    selectedCycleKey: string | null;
    selectedCycleStart: string | null;
    selectedCycleEnd: string | null;
    selectedCycleLabel: string;
    isSingleCycle: boolean;
    weeksCount: number;
    activeCycleKey: string;
    cycleName: string;
    cycleStartDate: string;
    cycleEndDate: string;
    previousCycleKey?: string;
    previousCycleLabel?: string;
    previousCycleStart?: string;
    previousCycleEnd?: string;
    periodWeeks?: Array<{
      weekIndex: number;
      weekNumber: string;
      startDate: string;
      endDate: string;
      dateRangeLabel: string;
    }>;
  };
  userRole: string;
  isScopedToDept: boolean;
}

type TabType = 'departments' | 'faculty' | 'courses';
type PeriodType = 'active_cycle' | 'previous_month' | 'all' | 'custom_cycle';

type DeptSortKey =
  | 'departmentName'
  | 'facultyName'
  | 'claimsCount'
  | 'theoreticalHours'
  | 'totalHours'
  | 'overCapCount'
  | 'totalCostIQD'
  | 'budgetSharePercent';

type TeacherSortKey =
  | 'name'
  | 'hourlyRateIQD'
  | 'department'
  | 'maxWeeklyHours'
  | 'peakWeeklyHours'
  | 'approvedHours'
  | 'totalOverCapHours'
  | 'rejectedCount'
  | 'totalEarnedIQD';

type CourseSortKey =
  | 'courseCode'
  | 'department'
  | 'stage'
  | 'sessionsCount'
  | 'theoreticalHours'
  | 'totalHours'
  | 'totalCostIQD';

const WEEKLY_GRID_COLS: Record<number, string> = {
  1: 'lg:grid-cols-1',
  2: 'lg:grid-cols-2',
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-5',
};

const TIU_LOGO_URL =
  'https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w';

function formatHoursCompact(h: number): string {
  return h % 1 === 0 ? `${h}` : h.toFixed(1);
}

function formatSignedNumber(n: number, decimals = 0): string {
  const prefix = n > 0 ? '+' : n < 0 ? '−' : '';
  const abs = Math.abs(n);
  return `${prefix}${decimals > 0 ? abs.toFixed(decimals) : Math.round(abs).toLocaleString()}`;
}

export default function ReportsPage() {
  const { user, role, isSuperAdmin, hasPermission, activeViewLabel } = useSession();
  const activeRole = role || 'TEACHER';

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

  // Period & Cycle State — defaults to Active Cycle
  const [period, setPeriod] = useState<PeriodType>('active_cycle');
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>('');
  const [selectedFaculty, setSelectedFaculty] = useState<string>('all');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('all');
  const [selectedRank, setSelectedRank] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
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

  // Stable report generation metadata for print header
  const [printMeta, setPrintMeta] = useState<{ refNo: string; timestamp: string }>({
    refNo: '',
    timestamp: '',
  });

  useEffect(() => {
    const now = new Date();
    const year = now.getFullYear();
    const seq = String(Math.floor(1000 + Math.random() * 9000));
    setPrintMeta({
      refNo: `TIU-FIN-${year}-${seq}`,
      timestamp: now.toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
  }, []);

  // Debounce search input cleanly
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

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
    async (silent = false, signal?: AbortSignal) => {
      try {
        if (!silent) setLoading(true);
        setError(null);

        const params = new URLSearchParams();
        if (period === 'custom_cycle' && selectedCycleKey) {
          params.set('cycle', selectedCycleKey);
        } else {
          params.set('period', period === 'custom_cycle' ? 'active_cycle' : period);
          if (selectedCycleKey && period !== 'all') {
            params.set('cycle', selectedCycleKey);
          }
        }
        if (selectedFaculty !== 'all') params.set('faculty', selectedFaculty);
        if (selectedDepartment !== 'all') params.set('department', selectedDepartment);
        if (selectedRank !== 'all') params.set('rank', selectedRank);
        if (debouncedSearch) params.set('search', debouncedSearch);

        const res = await fetch(`/api/admin/reports?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal,
        });
        const json = await res.json();

        if (signal?.aborted) return;

        if (json.success && json.data) {
          setData(json.data);
        } else {
          setError(json.error || 'Failed to load report data');
        }
      } catch (err: unknown) {
        if ((err as { name?: string } | null)?.name === 'AbortError' || signal?.aborted) return;
        console.warn('[ReportsPage] Fetch warning:', err);
        setError(err instanceof Error ? err.message : 'An error occurred while fetching reports');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [period, selectedCycleKey, selectedFaculty, selectedDepartment, selectedRank, debouncedSearch]
  );

  // Reactive fetch with abort cleanup
  useEffect(() => {
    if (!isAuthorized) return;
    const controller = new AbortController();
    fetchReportsData(false, controller.signal);
    return () => controller.abort();
  }, [isAuthorized, fetchReportsData]);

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

  // Quick period handlers (synced with Cycle Selector dropdown)
  const handleSelectQuickPeriod = (nextPeriod: 'active_cycle' | 'previous_month' | 'all') => {
    setPeriod(nextPeriod);
    if (nextPeriod === 'active_cycle') {
      setSelectedCycleKey(data?.periodInfo?.activeCycleKey || '');
    } else if (nextPeriod === 'previous_month') {
      setSelectedCycleKey(data?.periodInfo?.previousCycleKey || '');
    } else {
      setSelectedCycleKey('');
    }
    setExpandedTeacherId(null);
  };

  const handleSelectCycleFromDropdown = (val: string) => {
    if (val === 'all') {
      setPeriod('all');
      setSelectedCycleKey('');
      setExpandedTeacherId(null);
      return;
    }
    setSelectedCycleKey(val);
    if (val === data?.periodInfo?.activeCycleKey) {
      setPeriod('active_cycle');
    } else if (val === data?.periodInfo?.previousCycleKey) {
      setPeriod('previous_month');
    } else {
      setPeriod('custom_cycle');
    }
    setExpandedTeacherId(null);
  };

  // Faculty change scopes Department dropdown and resets mismatched department
  const handleFacultyChange = (facId: string) => {
    setSelectedFaculty(facId);
    if (facId !== 'all' && selectedDepartment !== 'all') {
      const deptStillInFaculty = (data?.departments || []).some(
        (d) =>
          (d.name === selectedDepartment || d.id === selectedDepartment) &&
          (d.facultyId === facId || d.facultyName === facId)
      );
      if (!deptStillInFaculty) {
        setSelectedDepartment('all');
      }
    }
  };

  // Cycle selector dropdown value & options
  const activeCycleDropdownValue = useMemo(() => {
    if (period === 'all') return 'all';
    if (selectedCycleKey) return selectedCycleKey;
    if (period === 'active_cycle') return data?.periodInfo?.activeCycleKey || 'all';
    if (period === 'previous_month') return data?.periodInfo?.previousCycleKey || 'all';
    return 'all';
  }, [period, selectedCycleKey, data?.periodInfo?.activeCycleKey, data?.periodInfo?.previousCycleKey]);

  const cycleSelectOptions = useMemo<CustomSelectOption[]>(() => {
    const cycles = data?.availableCycles || [];
    const opts: CustomSelectOption[] = cycles.map((c) => ({
      value: c.key,
      label: c.isActive ? `Active: ${c.rangeLabel}` : `${c.monthLabel} (${c.rangeLabel})`,
      badge: c.isActive ? 'Active' : c.isSealed ? 'Sealed' : `${c.weeksCount} wks`,
      description: `${c.approvedHours.toFixed(1)} hrs • IQD ${c.totalCostIQD.toLocaleString()}`,
    }));
    opts.push({
      value: 'all',
      label: 'All Time (Cumulative)',
      badge: 'All Cycles',
      description: 'Cumulative multi-cycle history & trend view',
    });
    return opts;
  }, [data?.availableCycles]);

  const facultySelectOptions = useMemo<CustomSelectOption[]>(() => {
    const facs = data?.faculties || [];
    return [
      { value: 'all', label: `All Faculties (${facs.length})` },
      ...facs.map((f) => ({
        value: f.id,
        label: f.name,
        badge: `${f.departmentCount} ${f.departmentCount === 1 ? 'dept' : 'depts'}`,
      })),
    ];
  }, [data?.faculties]);

  const selectedFacultyLabel = useMemo(() => {
    if (selectedFaculty === 'all') return 'All Faculties';
    const found = (data?.faculties || []).find(
      (f) => f.id === selectedFaculty || f.name === selectedFaculty
    );
    return found?.name || selectedFaculty;
  }, [selectedFaculty, data?.faculties]);

  // Departments scoped to selected Faculty
  const scopedDepartments = useMemo(() => {
    const all = data?.departments || [];
    if (selectedFaculty === 'all') return all;
    return all.filter((d) => d.facultyId === selectedFaculty || d.facultyName === selectedFaculty);
  }, [data?.departments, selectedFaculty]);

  const { academicDepartments, adminUnits } = useMemo(() => {
    const q = deptSearchText.trim().toLowerCase();
    const academic = scopedDepartments.filter(
      (d) =>
        d.isAcademic &&
        (!q || d.name.toLowerCase().includes(q) || d.facultyName.toLowerCase().includes(q))
    );
    const admin = scopedDepartments.filter(
      (d) =>
        !d.isAcademic &&
        (!q || d.name.toLowerCase().includes(q) || d.facultyName.toLowerCase().includes(q))
    );
    return { academicDepartments: academic, adminUnits: admin };
  }, [scopedDepartments, deptSearchText]);

  const selectedDepartmentLabel = useMemo(() => {
    if (selectedDepartment === 'all') return 'All Departments';
    return selectedDepartment;
  }, [selectedDepartment]);

  const periodDisplayInfo = useMemo(() => {
    const activeFallback = getActiveTIUPayrollCycle(new Date());
    if (period === 'all') {
      return {
        badge: 'All Time',
        dateRange: 'All Historical Academic Records (Cumulative)',
      };
    }
    if (data?.periodInfo?.selectedCycleStart && data?.periodInfo?.selectedCycleEnd) {
      const badge =
        period === 'active_cycle'
          ? 'Active Cycle'
          : period === 'previous_month'
          ? 'Previous Cycle'
          : 'Historical Cycle';
      return {
        badge,
        dateRange: `${data.periodInfo.selectedCycleLabel} (${data.periodInfo.selectedCycleStart} → ${data.periodInfo.selectedCycleEnd})`,
      };
    }
    if (period === 'previous_month') {
      const prevFallback = getPreviousTIUPayrollCycle(activeFallback.startDate);
      return {
        badge: 'Previous Cycle',
        dateRange: `${prevFallback.rangeLabel} (${prevFallback.startDate} → ${prevFallback.endDate})`,
      };
    }
    return {
      badge: 'Active Cycle',
      dateRange: `${activeFallback.label} (${activeFallback.startDate} → ${activeFallback.endDate})`,
    };
  }, [period, data?.periodInfo]);

  const isSingleCycle = period !== 'all';
  const weeksCount = data?.periodInfo?.weeksCount || 4;
  const kpis = data?.kpis;
  const breakdowns = data?.breakdowns;
  const cycleComparison = data?.cycleComparison;
  const monthlyTrend = data?.monthlyTrend || [];

  // ─────── GLOBAL TABLE SORTING (useTableSort across all 3 tables) ───────
  const deptComparators = useMemo(
    () => ({
      departmentName: { accessor: (d: DepartmentBreakdown) => d.departmentName, type: 'string' as const },
      facultyName: { accessor: (d: DepartmentBreakdown) => d.facultyName, type: 'string' as const },
      claimsCount: { accessor: (d: DepartmentBreakdown) => d.claimsCount, type: 'number' as const },
      theoreticalHours: { accessor: (d: DepartmentBreakdown) => d.theoreticalHours, type: 'number' as const },
      totalHours: { accessor: (d: DepartmentBreakdown) => d.totalHours, type: 'number' as const },
      overCapCount: { accessor: (d: DepartmentBreakdown) => d.overCapCount, type: 'number' as const },
      totalCostIQD: {
        accessor: (d: DepartmentBreakdown) => d.totalCostIQD,
        type: 'number' as const,
        tieBreaker: (d: DepartmentBreakdown) => d.departmentName,
        tieBreakerDirection: 'asc' as const,
        tieBreakerType: 'string' as const,
      },
      budgetSharePercent: { accessor: (d: DepartmentBreakdown) => d.budgetSharePercent, type: 'number' as const },
    }),
    []
  );

  const {
    sortedData: sortedDepartments,
    sortConfig: deptSortConfig,
    requestSort: requestDeptSort,
  } = useTableSort<DepartmentBreakdown, DeptSortKey>({
    data: breakdowns?.byDepartment || [],
    defaultSort: { key: 'totalCostIQD', direction: 'desc' },
    comparators: deptComparators,
  });

  const teacherComparators = useMemo(
    () => ({
      name: { accessor: (t: TeacherBreakdown) => t.name, type: 'string' as const },
      hourlyRateIQD: { accessor: (t: TeacherBreakdown) => t.hourlyRateIQD, type: 'number' as const },
      department: { accessor: (t: TeacherBreakdown) => t.department, type: 'string' as const },
      maxWeeklyHours: { accessor: (t: TeacherBreakdown) => t.maxWeeklyHours, type: 'number' as const },
      peakWeeklyHours: {
        accessor: (t: TeacherBreakdown) =>
          t.peakWeeklyHours ??
          Math.max(0, ...(t.weeklyBreakdown || []).map((w) => w.approvedHours)),
        type: 'number' as const,
      },
      approvedHours: { accessor: (t: TeacherBreakdown) => t.approvedHours, type: 'number' as const },
      totalOverCapHours: { accessor: (t: TeacherBreakdown) => t.totalOverCapHours || 0, type: 'number' as const },
      rejectedCount: { accessor: (t: TeacherBreakdown) => t.rejectedCount, type: 'number' as const },
      totalEarnedIQD: {
        accessor: (t: TeacherBreakdown) => t.totalEarnedIQD,
        type: 'number' as const,
        tieBreaker: (t: TeacherBreakdown) => t.name,
        tieBreakerDirection: 'asc' as const,
        tieBreakerType: 'string' as const,
      },
    }),
    []
  );

  const {
    sortedData: sortedTeachers,
    sortConfig: teacherSortConfig,
    requestSort: requestTeacherSort,
  } = useTableSort<TeacherBreakdown, TeacherSortKey>({
    data: breakdowns?.byTeacher || [],
    defaultSort: { key: 'totalEarnedIQD', direction: 'desc' },
    comparators: teacherComparators,
  });

  const courseComparators = useMemo(
    () => ({
      courseCode: { accessor: (c: CourseBreakdown) => c.courseCode, type: 'string' as const },
      department: { accessor: (c: CourseBreakdown) => c.department, type: 'string' as const },
      stage: { accessor: (c: CourseBreakdown) => c.stage, type: 'string' as const },
      sessionsCount: { accessor: (c: CourseBreakdown) => c.sessionsCount, type: 'number' as const },
      theoreticalHours: { accessor: (c: CourseBreakdown) => c.theoreticalHours, type: 'number' as const },
      totalHours: { accessor: (c: CourseBreakdown) => c.totalHours, type: 'number' as const },
      totalCostIQD: {
        accessor: (c: CourseBreakdown) => c.totalCostIQD,
        type: 'number' as const,
        tieBreaker: (c: CourseBreakdown) => c.courseCode,
        tieBreakerDirection: 'asc' as const,
        tieBreakerType: 'string' as const,
      },
    }),
    []
  );

  const {
    sortedData: sortedCourses,
    sortConfig: courseSortConfig,
    requestSort: requestCourseSort,
  } = useTableSort<CourseBreakdown, CourseSortKey>({
    data: breakdowns?.byCourse || [],
    defaultSort: { key: 'totalCostIQD', direction: 'desc' },
    comparators: courseComparators,
  });

  // Grand totals for footer & print
  const deptTotals = useMemo(() => {
    return sortedDepartments.reduce(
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
  }, [sortedDepartments]);

  const teacherTotals = useMemo(() => {
    return sortedTeachers.reduce(
      (acc, t) => {
        acc.hours += t.approvedHours;
        acc.overCapHours += t.totalOverCapHours || 0;
        acc.overCapWeeks += t.overCapWeeksCount || 0;
        acc.rejected += t.rejectedCount;
        acc.payout += t.totalEarnedIQD;
        return acc;
      },
      { hours: 0, overCapHours: 0, overCapWeeks: 0, rejected: 0, payout: 0 }
    );
  }, [sortedTeachers]);

  const courseTotals = useMemo(() => {
    return sortedCourses.reduce(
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
  }, [sortedCourses]);

  // Active drill-down / filter summary
  const hasActiveFilters =
    selectedFaculty !== 'all' ||
    selectedDepartment !== 'all' ||
    selectedRank !== 'all' ||
    Boolean(debouncedSearch);

  const activeFiltersSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (selectedFaculty !== 'all') parts.push(`Faculty: ${selectedFacultyLabel}`);
    if (selectedDepartment !== 'all') parts.push(`Department: ${selectedDepartmentLabel}`);
    if (selectedRank !== 'all') parts.push(`Rank: ${selectedRank}`);
    if (debouncedSearch) parts.push(`Search: "${debouncedSearch}"`);
    return parts.length > 0 ? parts.join(' • ') : 'University-Wide (No Narrowing Filters)';
  }, [selectedFaculty, selectedFacultyLabel, selectedDepartment, selectedDepartmentLabel, selectedRank, debouncedSearch]);

  const handleClearAllFilters = () => {
    setSelectedFaculty('all');
    setSelectedDepartment('all');
    setSelectedRank('all');
    setSearchQuery('');
    setDebouncedSearch('');
  };

  // CSV Export — strictly respects all active filters & current table sorting
  const handleExportCSV = () => {
    if (!data) return;
    const nowStr = new Date().toISOString().split('T')[0];
    const scopeSlug =
      period === 'all'
        ? 'ALL_TIME'
        : (data.periodInfo.selectedCycleKey || period).replace(/[^a-zA-Z0-9_-]/g, '');
    const filename = `TIU_Reports_${activeTab.toUpperCase()}_${scopeSlug}_${nowStr}.csv`;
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
          'Over-Cap Weeks',
          'Total Cost (IQD)',
          'Total Cost (USD)',
          'Budget Share %',
        ],
        ...sortedDepartments.map((d) => [
          `"${(d.departmentName || '').replace(/"/g, '""')}"`,
          `"${(d.facultyName || '').replace(/"/g, '""')}"`,
          d.claimsCount,
          d.teacherCount,
          d.theoreticalHours.toFixed(1),
          d.practicalHours.toFixed(1),
          d.totalHours.toFixed(1),
          d.overCapCount,
          d.totalCostIQD,
          d.totalCostUSD.toFixed(2),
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
          isSingleCycle ? `Weekly Distribution (W1-W${weeksCount})` : 'Weekly Cap Compliance',
          'Peak Single-Week Hours',
          'Approved Hours',
          'Over-Cap Hours',
          'Over-Cap Weeks',
          'Rejected Claims',
          'Total Payout (IQD)',
        ],
        ...sortedTeachers.map((t) => {
          const distSummary = isSingleCycle
            ? [
                ...(t.weeklyBreakdown || []).map((w) => `${w.weekNumber}: ${w.approvedHours}h`),
                ...(t.priorCycleCarryoverHours && t.priorCycleCarryoverHours > 0
                  ? [`Prior Cycle: ${t.priorCycleCarryoverHours}h`]
                  : []),
              ].join(' | ')
            : `Peak: ${(t.peakWeeklyHours || 0).toFixed(1)}h/wk (${t.overCapWeeksCount} wks over cap)`;

          return [
            `"${(t.name || '').replace(/"/g, '""')}"`,
            `"${(t.email || '').replace(/"/g, '""')}"`,
            `"${(t.department || '').replace(/"/g, '""')}"`,
            `"${(t.academicTitle || '').replace(/"/g, '""')}"`,
            t.hourlyRateIQD,
            t.maxWeeklyHours,
            `"${distSummary.replace(/"/g, '""')}"`,
            (t.peakWeeklyHours || 0).toFixed(1),
            t.approvedHours.toFixed(1),
            (t.totalOverCapHours || 0).toFixed(1),
            t.overCapWeeksCount || 0,
            t.rejectedCount,
            t.totalEarnedIQD,
          ];
        }),
      ]
        .map((e) => e.join(','))
        .join('\n');
    } else {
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
        ...sortedCourses.map((c) => [
          `"${(c.courseCode || '').replace(/"/g, '""')}"`,
          `"${(c.courseName || '').replace(/"/g, '""')}"`,
          `"${(c.department || '').replace(/"/g, '""')}"`,
          `"${(c.stage || '').replace(/"/g, '""')}"`,
          c.sessionsCount,
          c.theoreticalHours.toFixed(1),
          c.practicalHours.toFixed(1),
          c.totalHours.toFixed(1),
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
    URL.revokeObjectURL(url);
  };

  // Print Official Report — refreshes timestamp & triggers native @media print A4 layout
  const handlePrintOfficialReport = () => {
    if (!data) return;
    setPrintMeta((prev) => ({
      refNo: prev.refNo || `TIU-FIN-${new Date().getFullYear()}-1001`,
      timestamp: new Date().toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    }));
    setTimeout(() => {
      window.print();
    }, 60);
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

  // Strictly exclude 0.0 hrs / IQD 0 ghost departments from the Expenditure & Load Ranking panel
  // so rendered rows always match the "N Active Depts" counter 1-to-1
  const panelDepartments = (breakdowns?.panelDepartments || breakdowns?.byDepartment || []).filter(
    (d) => d.totalHours > 0 || d.totalCostIQD > 0
  );
  const panelRanks = (breakdowns?.panelAcademicRanks || breakdowns?.byAcademicRank || []).filter(
    (r) => r.totalHours > 0 || r.totalCostIQD > 0
  );

  const pipeline = kpis?.pipeline || {
    paid: { count: kpis?.statusCounts.paid || 0, hours: 0, costIQD: kpis?.paidCostIQD || 0 },
    approvedUnpaid: {
      count: kpis?.statusCounts.approved || 0,
      hours: 0,
      costIQD: kpis?.unpaidApprovedCostIQD || 0,
    },
    pending: { count: kpis?.statusCounts.pending || 0, hours: 0, costIQD: 0 },
    rejected: { count: kpis?.statusCounts.rejected || 0, hours: 0, costIQD: 0 },
  };

  const pipelineTotalIQD =
    pipeline.paid.costIQD +
    pipeline.approvedUnpaid.costIQD +
    pipeline.pending.costIQD +
    pipeline.rejected.costIQD;

  const peakTrendCost = monthlyTrend.reduce((m, pt) => Math.max(m, pt.totalCostIQD), 0);
  const liveIqdPerUsd = Number(data?.iqdPerUsd || kpis?.iqdPerUsd || kpis?.exchangeRatePerUSD || 1550);
  const liveIqdPer100 = Number(data?.iqdPer100Usd || kpis?.iqdPer100Usd || kpis?.exchangeRateRaw || 155000);

  return (
    <div className="min-h-screen bg-[#f8f9ff] text-slate-800 print:bg-white print:min-h-0">
      {/* Navigation Sidebar */}
      <div className="print:hidden">
        <Sidebar activeItem="reports" />
      </div>

      {/* Main Container */}
      <div className="portal-content-offset print:pl-0">
        {/* Global Header */}
        <div className="print:hidden">
          <Header
            breadcrumbCategory="Management & System"
            breadcrumbPage="Reports & Analytics"
            activeViewLabel={activeViewLabel}
          />
        </div>

        {/* ══════════════════════ SCREEN DASHBOARD (Hidden during print) ══════════════════════ */}
        <main className="w-full pt-20 pb-20 px-3 sm:px-6 lg:px-8 print:hidden">
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Top Title & Action Bar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#540225]/8 text-[#540225] border border-[#540225]/15 text-xs font-bold uppercase tracking-wider mb-2">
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

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleExportCSV}
                  disabled={loading || !data}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold border border-slate-200 transition-all shadow-2xs hover:border-slate-300 disabled:opacity-50 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={handlePrintOfficialReport}
                  disabled={loading || !data}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-white" />
                  Print Official Report
                </button>
              </div>
            </div>

            {/* Filter & Cycle Control Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
              {/* Row 1: Quick Period Pills + Historical Cycle Selector */}
              <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
                <div className="flex items-center flex-wrap gap-1.5 p-1 bg-slate-100/90 rounded-xl border border-slate-200/70">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider px-2 flex items-center gap-1">
                    <SlidersHorizontal className="w-3 h-3 text-slate-400" />
                    Period:
                  </span>
                  {(
                    [
                      { id: 'active_cycle', label: 'Active Cycle' },
                      { id: 'previous_month', label: 'Previous Cycle' },
                      { id: 'all', label: 'All Time' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectQuickPeriod(p.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        period === p.id
                          ? 'bg-[#540225] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {/* Historical Cycle Selector Dropdown */}
                <div className="flex items-center gap-2 lg:min-w-[290px]">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap hidden sm:inline">
                    Cycle:
                  </span>
                  <div className="flex-1">
                    <CustomSelect
                      value={activeCycleDropdownValue}
                      onChange={handleSelectCycleFromDropdown}
                      options={cycleSelectOptions}
                      placeholder="Select billing cycle..."
                      searchable={false}
                      triggerClassName="h-9 text-xs font-bold text-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* Row 2: Faculty Filter + Scoped Department Filter + Search */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-slate-100">
                {/* Faculty Dropdown */}
                <div className="md:col-span-4">
                  <CustomSelect
                    value={selectedFaculty}
                    onChange={handleFacultyChange}
                    options={facultySelectOptions}
                    placeholder="All Faculties"
                    searchable={true}
                    searchPlaceholder="Filter faculties..."
                    triggerClassName="h-9 text-xs font-bold text-slate-800"
                  />
                </div>

                {/* Scoped Department Popover Dropdown */}
                <div className="md:col-span-4 relative" ref={deptDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setIsDeptDropdownOpen(!isDeptDropdownOpen)}
                    className="w-full h-9 bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 px-3 rounded-xl shadow-2xs flex items-center justify-between text-left transition-all cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0 pr-2">
                      <Building2 className="w-3.5 h-3.5 text-[#540225] shrink-0" />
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

                  {isDeptDropdownOpen && (
                    <div className="absolute left-0 top-full mt-1.5 w-full min-w-[280px] bg-white border border-slate-200 rounded-xl shadow-xl z-50 p-1.5 max-h-80 overflow-y-auto">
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

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDepartment('all');
                          setIsDeptDropdownOpen(false);
                          setDeptSearchText('');
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          selectedDepartment === 'all'
                            ? 'bg-[#540225]/8 text-[#540225]'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Building2 className="w-3.5 h-3.5 text-[#540225]" />
                          All Departments ({scopedDepartments.length})
                        </span>
                        {selectedDepartment === 'all' && <Check className="w-3.5 h-3.5 text-[#540225]" />}
                      </button>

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
                              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                                selectedDepartment === dept.name
                                  ? 'bg-[#540225]/8 text-[#540225] font-bold'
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
                              className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs font-medium transition-colors text-left cursor-pointer ${
                                selectedDepartment === dept.name
                                  ? 'bg-[#540225]/8 text-[#540225] font-bold'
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
                <div className="md:col-span-4 relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search faculty, course, rank..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full h-9 bg-slate-50 hover:bg-slate-100/70 focus:bg-white text-slate-800 text-xs pl-8 pr-8 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#540225]/20 focus:border-[#540225] transition-all"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      aria-label="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Row 3: Selected Accounting Window + Active Drill-Down Pills */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                <div className="flex items-center flex-wrap gap-2">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="font-semibold text-slate-700">Selected Accounting Window:</span>
                  <span className="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-800 font-mono text-[11px] font-semibold border border-slate-200">
                    {periodDisplayInfo.dateRange}
                  </span>
                  {isSingleCycle && weeksCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-mono text-[10px] font-semibold border border-slate-200">
                      W1–W{weeksCount} ({weeksCount} weeks)
                    </span>
                  )}
                </div>

                {data?.isScopedToDept && (
                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold border border-amber-200">
                    Scoped to Your Department(s)
                  </span>
                )}
              </div>

              {/* Removable Active Drill-Down Pills */}
              {hasActiveFilters && (
                <div className="flex items-center flex-wrap gap-2 pt-2 border-t border-slate-100">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                    <Filter className="w-3 h-3 text-[#540225]" />
                    Active Filters:
                  </span>
                  {selectedFaculty !== 'all' && (
                    <button
                      type="button"
                      onClick={() => handleFacultyChange('all')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#540225]/10 text-[#540225] border border-[#540225]/20 text-[11px] font-bold hover:bg-[#540225]/15 transition-colors cursor-pointer"
                    >
                      <span>Faculty: {selectedFacultyLabel}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {selectedDepartment !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedDepartment('all')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#540225]/10 text-[#540225] border border-[#540225]/20 text-[11px] font-bold hover:bg-[#540225]/15 transition-colors cursor-pointer"
                    >
                      <span>Filtered by: {selectedDepartmentLabel}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {selectedRank !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedRank('all')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#540225]/10 text-[#540225] border border-[#540225]/20 text-[11px] font-bold hover:bg-[#540225]/15 transition-colors cursor-pointer"
                    >
                      <span>Filtered by: {selectedRank}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {debouncedSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setDebouncedSearch('');
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold hover:bg-slate-200/70 transition-colors cursor-pointer"
                    >
                      <span>Search: &ldquo;{debouncedSearch}&rdquo;</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClearAllFilters}
                    className="text-[11px] font-semibold text-slate-500 hover:text-[#540225] underline underline-offset-2 ml-1 cursor-pointer"
                  >
                    Clear all
                  </button>
                </div>
              )}
            </div>

            {/* Error Banner */}
            {error && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center gap-3 text-red-800 text-xs">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                <span className="font-semibold">{error}</span>
              </div>
            )}

            {/* EXECUTIVE KPI STRIP (4 CARDS WITH CYCLE-OVER-CYCLE DELTAS) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Approved Extra Hours */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Approved Extra Hours
                    </span>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tabular-nums">
                        {loading ? '...' : (kpis?.totalApprovedHours || 0).toFixed(1)}
                      </span>
                      <span className="text-xs font-bold text-slate-400">hrs</span>
                    </div>
                    {isSingleCycle && cycleComparison?.hasPriorData && (
                      <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums">
                        {cycleComparison.hoursDelta > 0 ? (
                          <TrendingUp className="w-3 h-3 text-[#540225]" />
                        ) : cycleComparison.hoursDelta < 0 ? (
                          <TrendingDown className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Minus className="w-3 h-3 text-slate-400" />
                        )}
                        <span
                          className={
                            cycleComparison.hoursDelta > 0
                              ? 'text-[#540225]'
                              : cycleComparison.hoursDelta < 0
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }
                        >
                          {cycleComparison.hoursDeltaPercent !== null
                            ? `${formatSignedNumber(cycleComparison.hoursDeltaPercent, 1)}% hrs`
                            : `${formatSignedNumber(cycleComparison.hoursDelta, 1)} hrs`}
                        </span>
                        <span className="text-slate-400 font-normal">vs. prev cycle</span>
                      </div>
                    )}
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-[#540225]/8 text-[#540225] flex items-center justify-center border border-[#540225]/15 shrink-0">
                    <Clock className="w-5 h-5 text-[#540225]" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 tabular-nums">
                    Theo: {(kpis?.theoreticalHours || 0).toFixed(1)}h
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200/70 tabular-nums">
                    Prac: {(kpis?.practicalHours || 0).toFixed(1)}h
                  </span>
                </div>
              </div>

              {/* Card 2: Total Financial Liability */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Total Financial Liability
                    </span>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="text-xs font-bold text-slate-500">IQD</span>
                      <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tabular-nums">
                        {loading ? '...' : (kpis?.totalCostIQD || 0).toLocaleString()}
                      </span>
                    </div>
                    {isSingleCycle && cycleComparison?.hasPriorData && (
                      <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums">
                        {cycleComparison.costDeltaIQD > 0 ? (
                          <TrendingUp className="w-3 h-3 text-[#540225]" />
                        ) : cycleComparison.costDeltaIQD < 0 ? (
                          <TrendingDown className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Minus className="w-3 h-3 text-slate-400" />
                        )}
                        <span
                          className={
                            cycleComparison.costDeltaIQD > 0
                              ? 'text-[#540225]'
                              : cycleComparison.costDeltaIQD < 0
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }
                        >
                          {formatSignedNumber(cycleComparison.costDeltaIQD)} IQD
                        </span>
                        <span className="text-slate-400 font-normal">vs. prev cycle</span>
                      </div>
                    )}
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center border border-emerald-200/70 shrink-0">
                    <Coins className="w-5 h-5 text-emerald-700" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="truncate pr-1">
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
                              <strong className="text-slate-800 font-semibold">{split.exactUSDFormatted}</strong>
                              {(split.isSplit || split.isOnlyIQD) && (
                                <span className="text-slate-500 ml-1">({split.formattedDisplay})</span>
                              )}
                            </span>
                          );
                        }
                        return (
                          <span>
                            ≈ ${(kpis?.totalCostUSD || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} USD
                          </span>
                        );
                      })()}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      @ {liveIqdPerUsd.toLocaleString()} IQD/$
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] pt-0.5 tabular-nums">
                    <span className="text-emerald-700 font-semibold">
                      Paid: {(kpis?.paidCostIQD || 0).toLocaleString()}
                    </span>
                    <span className="text-amber-700 font-semibold">
                      Unpaid: {(kpis?.unpaidApprovedCostIQD || 0).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              {/* Card 3: Approval & Compliance Rate */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Approval &amp; Compliance Rate
                    </span>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tabular-nums">
                        {loading ? '...' : `${kpis?.approvalRatePercent || 0}%`}
                      </span>
                      <span className="text-xs font-bold text-emerald-700">Approved</span>
                    </div>
                    {isSingleCycle &&
                      cycleComparison?.hasPriorData &&
                      cycleComparison.approvalRateDelta !== null && (
                        <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums">
                          {cycleComparison.approvalRateDelta > 0 ? (
                            <TrendingUp className="w-3 h-3 text-emerald-700" />
                          ) : cycleComparison.approvalRateDelta < 0 ? (
                            <TrendingDown className="w-3 h-3 text-[#540225]" />
                          ) : (
                            <Minus className="w-3 h-3 text-slate-400" />
                          )}
                          <span
                            className={
                              cycleComparison.approvalRateDelta > 0
                                ? 'text-emerald-700'
                                : cycleComparison.approvalRateDelta < 0
                                ? 'text-[#540225]'
                                : 'text-slate-500'
                            }
                          >
                            {formatSignedNumber(cycleComparison.approvalRateDelta, 1)} pts
                          </span>
                          <span className="text-slate-400 font-normal">vs. prev cycle</span>
                        </div>
                      )}
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center border border-slate-200 shrink-0">
                    <ShieldCheck className="w-5 h-5 text-slate-700" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500 font-medium truncate">
                    {(kpis?.statusCounts.approved || 0) + (kpis?.statusCounts.paid || 0)} Approved •{' '}
                    {kpis?.statusCounts.rejected || 0} Rejected
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${
                      (kpis?.overCapCount || 0) > 0
                        ? 'text-amber-800 bg-amber-50 border-amber-200'
                        : 'text-emerald-800 bg-emerald-50 border-emerald-200'
                    }`}
                    title="Distinct calendar teacher-weeks exceeding the institutional weekly hours cap"
                  >
                    {(kpis?.overCapCount || 0) > 0 && <AlertTriangle className="w-3 h-3 text-amber-600" />}
                    {kpis?.overCapCount || 0} Over-Cap Wks
                  </span>
                </div>
              </div>

              {/* Card 4: Top Utilizing Department (Clean 2-line wrap, zero mid-word clipping) */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs hover:border-[#540225]/30 transition-all flex flex-col justify-between">
                <div className="flex items-start justify-between gap-2.5 mb-3">
                  <div className="min-w-0 flex-1">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      Top Utilizing Department
                    </span>
                    <h3
                      className="font-headline text-base sm:text-lg font-extrabold text-[#0b1c30] leading-snug line-clamp-2 break-words mt-1"
                      title={kpis?.topDepartment?.name || 'N/A'}
                    >
                      {loading ? '...' : kpis?.topDepartment?.name || 'N/A'}
                    </h3>
                    {kpis?.topDepartment?.facultyName && (
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {kpis.topDepartment.facultyName}
                      </p>
                    )}
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-[#540225]/8 text-[#540225] flex items-center justify-center border border-[#540225]/15 shrink-0">
                    <Building2 className="w-5 h-5 text-[#540225]" />
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-slate-700 tabular-nums">
                    IQD {(kpis?.topDepartment?.totalCostIQD || 0).toLocaleString()}
                  </span>
                  <span className="inline-flex items-center font-bold text-[#540225] bg-[#540225]/8 px-2 py-0.5 rounded border border-[#540225]/15 text-[10px] shrink-0 tabular-nums">
                    {kpis?.topDepartment?.hoursSharePercent || 0}% of hours
                  </span>
                </div>
              </div>
            </div>

            {/* MONTHLY EXPENDITURE TREND STRIP (Rendered in All Time mode) */}
            {period === 'all' && monthlyTrend.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="font-headline text-base font-extrabold text-[#0b1c30] flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-[#540225]" />
                      Monthly Expenditure Trend
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Approved extra hours and IQD payroll liability by TIU billing cycle — click any cycle to inspect it directly
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-slate-500">
                    {monthlyTrend.length} Billing {monthlyTrend.length === 1 ? 'Cycle' : 'Cycles'}
                  </span>
                </div>

                <div className="space-y-3">
                  {monthlyTrend.map((pt) => {
                    const widthPct =
                      peakTrendCost > 0 ? Math.max(Math.round((pt.totalCostIQD / peakTrendCost) * 100), 4) : 4;
                    const isPeak = peakTrendCost > 0 && pt.totalCostIQD === peakTrendCost;
                    return (
                      <button
                        key={pt.cycleKey}
                        type="button"
                        onClick={() => handleSelectCycleFromDropdown(pt.cycleKey)}
                        className="w-full text-left group rounded-xl p-2.5 -mx-2.5 hover:bg-slate-50 transition-colors cursor-pointer"
                        title={`Click to inspect ${pt.monthLabel} (${pt.rangeLabel})`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs mb-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-[#0b1c30] group-hover:text-[#540225] transition-colors">
                              {pt.monthLabel}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">{pt.rangeLabel}</span>
                            {pt.isActive && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#540225]/10 text-[#540225] border border-[#540225]/20">
                                Active
                              </span>
                            )}
                            {isPeak && monthlyTrend.length > 1 && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                Peak Cycle
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-4 tabular-nums">
                            <span className="text-[11px] font-semibold text-slate-600">
                              {pt.approvedHours.toFixed(1)} hrs ({pt.claimCount}{' '}
                              {pt.claimCount === 1 ? 'claim' : 'claims'})
                            </span>
                            <span className="font-mono font-bold text-[#0b1c30] min-w-[115px] text-right">
                              IQD {pt.totalCostIQD.toLocaleString()}
                            </span>
                          </div>
                        </div>
                        <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              isPeak || pt.isActive
                                ? 'bg-gradient-to-r from-[#721c3b] to-[#540225]'
                                : 'bg-slate-600 group-hover:bg-[#540225]/80'
                            }`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* VISUAL BREAKDOWN PANELS (2-COLUMN GRID WITH CLICK-TO-FILTER DRILL-DOWN) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column (7 cols): Department Expenditure & Load Ranking */}
              <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="font-headline text-base font-extrabold text-[#0b1c30] flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-[#540225]" />
                      Department Expenditure &amp; Load Ranking
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Click any department row to filter KPIs and breakdown tables
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-slate-400">
                    {panelDepartments.length} Active Depts
                  </span>
                </div>

                <div className="space-y-2.5">
                  {loading ? (
                    <div className="py-12 text-center text-xs text-slate-400">
                      Loading department rankings...
                    </div>
                  ) : panelDepartments.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400">
                      No departmental data for this period
                    </div>
                  ) : (
                    panelDepartments.map((dept, index) => {
                      const isSelected =
                        selectedDepartment !== 'all' &&
                        (selectedDepartment.toLowerCase() === dept.departmentName.toLowerCase() ||
                          selectedDepartment === dept.departmentId);

                      return (
                        <button
                          key={dept.departmentId}
                          type="button"
                          onClick={() =>
                            setSelectedDepartment(isSelected ? 'all' : dept.departmentName)
                          }
                          className={`w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer space-y-1.5 ${
                            isSelected
                              ? 'bg-[#540225]/5 border-[#540225]/40 ring-1 ring-[#540225]/20'
                              : 'border-transparent hover:bg-slate-50 hover:border-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-5 h-5 rounded-full flex items-center justify-center font-mono font-bold text-[10px] shrink-0 ${
                                  index === 0 || isSelected
                                    ? 'bg-[#540225] text-white'
                                    : index === 1
                                    ? 'bg-slate-700 text-white'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                #{index + 1}
                              </span>
                              <span className="font-bold text-slate-800 truncate">
                                {dept.departmentName}
                              </span>
                              <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                                ({dept.facultyName})
                              </span>
                              {isSelected && (
                                <span className="px-1.5 py-0.5 rounded bg-[#540225] text-white text-[9px] font-bold uppercase tracking-wide shrink-0">
                                  Filtered
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3 shrink-0 tabular-nums">
                              <span className="font-mono text-xs font-bold text-[#0b1c30]">
                                IQD {dept.totalCostIQD.toLocaleString()}
                              </span>
                              <span className="text-[11px] text-slate-400 font-medium">
                                {dept.totalHours.toFixed(1)} hrs
                              </span>
                              <span className="font-mono text-[11px] font-bold text-[#540225] w-11 text-right">
                                {dept.budgetSharePercent}%
                              </span>
                            </div>
                          </div>
                          <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-[#721c3b] to-[#540225] rounded-full transition-all duration-500"
                              style={{ width: `${Math.max(dept.budgetSharePercent, 2)}%` }}
                            />
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Column (5 cols): Cost by Academic Rank & Expanded Pipeline */}
              <div className="lg:col-span-5 space-y-6">
                {/* Upper: Cost by Academic Rank (Clickable Drill-Down + Reconciled Canonical Ranks) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h2 className="font-headline text-base font-extrabold text-[#0b1c30] flex items-center gap-2">
                        <GraduationCap className="w-4 h-4 text-[#540225]" />
                        Cost by Academic Rank
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Click a rank to filter KPIs and tables
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {loading ? (
                      <div className="py-8 text-center text-xs text-slate-400">
                        Loading rank distribution...
                      </div>
                    ) : panelRanks.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        No approved academic rank hours in this period
                      </div>
                    ) : (
                      panelRanks.map((rank) => {
                        const isRankSelected =
                          selectedRank !== 'all' &&
                          selectedRank.toLowerCase() === rank.academicTitle.toLowerCase();

                        return (
                          <button
                            key={rank.academicTitle}
                            type="button"
                            onClick={() =>
                              setSelectedRank(isRankSelected ? 'all' : rank.academicTitle)
                            }
                            className={`w-full text-left p-2 rounded-xl border transition-all cursor-pointer space-y-1 ${
                              isRankSelected
                                ? 'bg-[#540225]/5 border-[#540225]/40 ring-1 ring-[#540225]/20'
                                : 'border-transparent hover:bg-slate-50 hover:border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`font-bold truncate ${
                                    isRankSelected ? 'text-[#540225]' : 'text-slate-700'
                                  }`}
                                >
                                  {rank.academicTitle}
                                </span>
                                {isRankSelected && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#540225] text-white text-[9px] font-bold uppercase shrink-0">
                                    Filtered
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                <span
                                  className="text-[11px] font-mono text-slate-500"
                                  title={
                                    rank.hasMixedRates
                                      ? `Weighted average across multiple snapshotted rates (${rank.totalHours.toFixed(1)} hrs total)`
                                      : rank.isSnapshottedRate && rank.canonicalRateIQD
                                      ? `Settled at snapshotted rate IQD ${rank.hourlyRateIQD.toLocaleString()}/hr (current tier: IQD ${rank.canonicalRateIQD.toLocaleString()}/hr)`
                                      : `Canonical rate: IQD ${rank.hourlyRateIQD.toLocaleString()}/hr`
                                  }
                                >
                                  @ IQD {rank.hourlyRateIQD.toLocaleString()}/hr
                                  {rank.hasMixedRates
                                    ? ' (mixed)'
                                    : rank.isSnapshottedRate
                                    ? ' (snapshotted)'
                                    : ''}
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
                                className={`h-full rounded-full transition-all duration-500 ${
                                  isRankSelected ? 'bg-[#540225]' : 'bg-slate-700'
                                }`}
                                style={{ width: `${Math.max(rank.sharePercent, 3)}%` }}
                              />
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Lower: Instructional Split & Financial Liability Pipeline */}
                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-4">
                  <div>
                    <h3 className="font-headline text-sm font-extrabold text-[#0b1c30] flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#540225]" />
                      Instructional Split &amp; Liability Pipeline
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Session breakdown and settled cash vs. open liability
                    </p>
                  </div>

                  {/* Theoretical vs Practical Bar */}
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-slate-600">Session Type Ratio</span>
                      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                        <span className="text-[#540225] font-bold">
                          Theo: {(kpis?.theoreticalHours || 0).toFixed(1)}h (
                          {kpis?.totalApprovedHours
                            ? Math.round((kpis.theoreticalHours / kpis.totalApprovedHours) * 100)
                            : 0}
                          %)
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="text-slate-700 font-bold">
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
                        className="bg-[#540225] h-full transition-all duration-500"
                        style={{
                          width: `${
                            kpis?.totalApprovedHours
                              ? (kpis.theoreticalHours / kpis.totalApprovedHours) * 100
                              : 0
                          }%`,
                        }}
                      />
                      <div
                        className="bg-slate-500 h-full transition-all duration-500"
                        style={{
                          width: `${
                            kpis?.totalApprovedHours
                              ? (kpis.practicalHours / kpis.totalApprovedHours) * 100
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* 4-Stage Workflow & Financial Pipeline */}
                  <div className="pt-2 border-t border-slate-100 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-600">Financial Liability Pipeline</span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {kpis?.statusCounts.total || 0} Total Claims
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {/* Paid / Sealed */}
                      <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-2.5">
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                          <span>Paid / Sealed</span>
                          <span className="font-mono px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-900">
                            {pipeline.paid.count}
                          </span>
                        </div>
                        <div className="font-mono text-xs font-extrabold text-slate-900 mt-1 tabular-nums">
                          IQD {pipeline.paid.costIQD.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          {pipeline.paid.hours.toFixed(1)} hrs settled
                        </div>
                      </div>

                      {/* Approved (Unpaid) */}
                      <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-2.5">
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-amber-900">
                          <span>Approved (Unpaid)</span>
                          <span className="font-mono px-1.5 py-0.2 rounded bg-amber-100 text-amber-900">
                            {pipeline.approvedUnpaid.count}
                          </span>
                        </div>
                        <div className="font-mono text-xs font-extrabold text-slate-900 mt-1 tabular-nums">
                          IQD {pipeline.approvedUnpaid.costIQD.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          {pipeline.approvedUnpaid.hours.toFixed(1)} hrs open cash
                        </div>
                      </div>

                      {/* Pending Review */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-700">
                          <span>Pending Review</span>
                          <span className="font-mono px-1.5 py-0.2 rounded bg-slate-200/80 text-slate-800">
                            {pipeline.pending.count}
                          </span>
                        </div>
                        <div className="font-mono text-xs font-extrabold text-slate-900 mt-1 tabular-nums">
                          IQD {pipeline.pending.costIQD.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          {pipeline.pending.hours.toFixed(1)} hrs in queue
                        </div>
                      </div>

                      {/* Rejected */}
                      <div className="rounded-xl border border-rose-200/80 bg-rose-50/40 p-2.5">
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-rose-800">
                          <span>Rejected</span>
                          <span className="font-mono px-1.5 py-0.2 rounded bg-rose-100 text-rose-900">
                            {pipeline.rejected.count}
                          </span>
                        </div>
                        <div className="font-mono text-xs font-extrabold text-slate-900 mt-1 tabular-nums">
                          IQD {pipeline.rejected.costIQD.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          {pipeline.rejected.hours.toFixed(1)} hrs declined
                        </div>
                      </div>
                    </div>

                    {/* Stacked Pipeline Bar */}
                    {pipelineTotalIQD > 0 && (
                      <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden flex">
                        {pipeline.paid.costIQD > 0 && (
                          <div
                            className="bg-emerald-600 h-full transition-all duration-500"
                            style={{ width: `${(pipeline.paid.costIQD / pipelineTotalIQD) * 100}%` }}
                            title={`Paid / Sealed: IQD ${pipeline.paid.costIQD.toLocaleString()}`}
                          />
                        )}
                        {pipeline.approvedUnpaid.costIQD > 0 && (
                          <div
                            className="bg-amber-500 h-full transition-all duration-500"
                            style={{
                              width: `${(pipeline.approvedUnpaid.costIQD / pipelineTotalIQD) * 100}%`,
                            }}
                            title={`Approved (Unpaid): IQD ${pipeline.approvedUnpaid.costIQD.toLocaleString()}`}
                          />
                        )}
                        {pipeline.pending.costIQD > 0 && (
                          <div
                            className="bg-slate-400 h-full transition-all duration-500"
                            style={{
                              width: `${(pipeline.pending.costIQD / pipelineTotalIQD) * 100}%`,
                            }}
                            title={`Pending Review: IQD ${pipeline.pending.costIQD.toLocaleString()}`}
                          />
                        )}
                        {pipeline.rejected.costIQD > 0 && (
                          <div
                            className="bg-rose-400 h-full transition-all duration-500"
                            style={{
                              width: `${(pipeline.rejected.costIQD / pipelineTotalIQD) * 100}%`,
                            }}
                            title={`Rejected: IQD ${pipeline.rejected.costIQD.toLocaleString()}`}
                          />
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* MULTI-TAB DETAILED ANALYTICAL TABLES (ALL 3 WITH GLOBAL SORTING) */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              {/* Tab Header Navigation */}
              <div className="flex items-center justify-between border-b border-slate-200 px-6 pt-4 pb-0 bg-slate-50/50 overflow-x-auto">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('departments')}
                    className={`inline-flex items-center gap-2 pb-3 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                      activeTab === 'departments'
                        ? 'border-[#540225] text-[#540225]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    Department Financial Summary
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        activeTab === 'departments'
                          ? 'bg-[#540225] text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {sortedDepartments.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('faculty')}
                    className={`inline-flex items-center gap-2 pb-3 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                      activeTab === 'faculty'
                        ? 'border-[#540225] text-[#540225]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Users className="w-4 h-4" />
                    Faculty Utilization &amp; Payouts
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        activeTab === 'faculty'
                          ? 'bg-[#540225] text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {sortedTeachers.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('courses')}
                    className={`inline-flex items-center gap-2 pb-3 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                      activeTab === 'courses'
                        ? 'border-[#540225] text-[#540225]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <BookOpen className="w-4 h-4" />
                    Course &amp; Stage Breakdown
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        activeTab === 'courses'
                          ? 'bg-[#540225] text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {sortedCourses.length}
                    </span>
                  </button>
                </div>
              </div>

              {/* TAB 1: Department Financial Summary */}
              {activeTab === 'departments' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider text-[11px] border-b border-slate-200">
                      <tr>
                        <SortableHeader
                          label="Department"
                          sortKey="departmentName"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Faculty"
                          sortKey="facultyName"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Claims"
                          sortKey="claimsCount"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Theo / Prac"
                          sortKey="theoreticalHours"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Total Hours"
                          sortKey="totalHours"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Over-Cap Wks"
                          sortKey="overCapCount"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Total Cost (IQD)"
                          sortKey="totalCostIQD"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          align="right"
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Budget Share %"
                          sortKey="budgetSharePercent"
                          sortConfig={deptSortConfig}
                          onSort={requestDeptSort}
                          align="right"
                          className="py-3 px-4"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loading ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center text-slate-400">
                            Loading departmental summaries...
                          </td>
                        </tr>
                      ) : sortedDepartments.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center text-slate-400">
                            No departmental claims found matching criteria.
                          </td>
                        </tr>
                      ) : (
                        sortedDepartments.map((dept) => (
                          <tr key={dept.departmentId} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3.5 px-4 font-bold text-slate-900">
                              <div className="flex items-center gap-2">
                                <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>{dept.departmentName}</span>
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-slate-500">{dept.facultyName}</td>
                            <td className="py-3.5 px-3 text-center font-mono font-medium text-slate-700 tabular-nums">
                              {dept.claimsCount}
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono text-[11px] text-slate-500 tabular-nums">
                              <span className="text-[#540225] font-semibold">
                                {dept.theoreticalHours.toFixed(1)}h
                              </span>{' '}
                              /{' '}
                              <span className="text-slate-700 font-semibold">
                                {dept.practicalHours.toFixed(1)}h
                              </span>
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono font-bold text-[#0b1c30] tabular-nums">
                              {dept.totalHours.toFixed(1)} hrs
                            </td>
                            <td className="py-3.5 px-3 text-center">
                              {dept.overCapCount > 0 ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold tabular-nums">
                                  {dept.overCapCount}
                                </span>
                              ) : (
                                <span className="text-slate-300 font-mono">—</span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                              IQD {dept.totalCostIQD.toLocaleString()}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-extrabold text-[#540225] tabular-nums">
                              {dept.budgetSharePercent}%
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {!loading && sortedDepartments.length > 0 && (
                      <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-900">
                        <tr>
                          <td colSpan={2} className="py-3 px-4 text-xs uppercase tracking-wider text-slate-600">
                            Grand Total ({sortedDepartments.length} Departments)
                          </td>
                          <td className="py-3 px-3 text-center font-mono tabular-nums">{deptTotals.claims}</td>
                          <td className="py-3 px-3 text-center font-mono text-[11px] tabular-nums">
                            {deptTotals.theo.toFixed(1)}h / {deptTotals.prac.toFixed(1)}h
                          </td>
                          <td className="py-3 px-3 text-center font-mono tabular-nums">
                            {deptTotals.hours.toFixed(1)} hrs
                          </td>
                          <td className="py-3 px-3 text-center font-mono tabular-nums">{deptTotals.overCap}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            IQD {deptTotals.costIQD.toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-[#540225] tabular-nums">100%</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}

              {/* TAB 2: Faculty Utilization & Payouts */}
              {activeTab === 'faculty' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider text-[11px] border-b border-slate-200">
                      <tr>
                        <SortableHeader
                          label="Staff Member"
                          sortKey="name"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Academic Title & Rate"
                          sortKey="hourlyRateIQD"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Department"
                          sortKey="department"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Weekly Cap"
                          sortKey="maxWeeklyHours"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label={
                            isSingleCycle
                              ? `Weekly Distribution (W1–W${weeksCount})`
                              : 'Weekly Cap Compliance'
                          }
                          sortKey="peakWeeklyHours"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          align="center"
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Approved Hours"
                          sortKey="approvedHours"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Over-Cap"
                          sortKey="totalOverCapHours"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Rejected"
                          sortKey="rejectedCount"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Total Payout (IQD)"
                          sortKey="totalEarnedIQD"
                          sortConfig={teacherSortConfig}
                          onSort={requestTeacherSort}
                          align="right"
                          className="py-3 px-4"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loading ? (
                        <tr>
                          <td colSpan={9} className="py-12 text-center text-slate-400">
                            Loading faculty payouts...
                          </td>
                        </tr>
                      ) : sortedTeachers.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-12 text-center text-slate-400">
                            No faculty claims recorded.
                          </td>
                        </tr>
                      ) : (
                        sortedTeachers.map((teacher) => {
                          const isExpanded = expandedTeacherId === teacher.id;
                          const weeks = teacher.weeklyBreakdown || [];
                          const calendarWeeks = teacher.calendarWeeks || [];
                          const peakHrs = teacher.peakWeeklyHours || 0;
                          const gridColsClass =
                            WEEKLY_GRID_COLS[Math.min(Math.max(weeks.length, 1), 5)] || 'lg:grid-cols-4';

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
                                        isExpanded
                                          ? 'rotate-90 text-[#540225] bg-[#540225]/10'
                                          : 'hover:text-slate-700'
                                      }`}
                                    >
                                      <ChevronRight className="w-3.5 h-3.5" />
                                    </span>
                                    <div>
                                      <div className="font-bold text-slate-900">{teacher.name}</div>
                                      <div className="text-[11px] text-slate-400 font-mono">
                                        {teacher.email}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3.5 px-4">
                                  <div className="font-semibold text-slate-800">{teacher.academicTitle}</div>
                                  <div
                                    className="text-[11px] font-mono text-slate-500 tabular-nums flex items-center gap-1 flex-wrap"
                                    title={
                                      teacher.hasMixedRates
                                        ? `Weighted effective rate across multiple snapshotted claims (${teacher.approvedHours.toFixed(1)} hrs = IQD ${teacher.totalEarnedIQD.toLocaleString()})`
                                        : teacher.isSnapshottedRate && teacher.canonicalHourlyRateIQD
                                        ? `Settled at snapshotted rate IQD ${teacher.hourlyRateIQD.toLocaleString()}/hr (current ${teacher.academicTitle} tier: IQD ${teacher.canonicalHourlyRateIQD.toLocaleString()}/hr)`
                                        : `Official rate: IQD ${teacher.hourlyRateIQD.toLocaleString()} / hr`
                                    }
                                  >
                                    <span>IQD {teacher.hourlyRateIQD.toLocaleString()} / hr</span>
                                    {teacher.hasMixedRates && (
                                      <span className="font-sans text-[10px] text-slate-400 font-medium">
                                        (mixed rates)
                                      </span>
                                    )}
                                    {!teacher.hasMixedRates && teacher.isSnapshottedRate && (
                                      <span className="font-sans text-[10px] text-slate-400 font-medium">
                                        (snapshotted)
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-slate-600 font-medium">
                                  {teacher.department}
                                </td>
                                <td className="py-3.5 px-3 text-center font-mono text-slate-500 whitespace-nowrap tabular-nums">
                                  {teacher.maxWeeklyHours} hrs/wk
                                </td>

                                {/* WEEKLY DISTRIBUTION (Single Cycle W1–W5) OR COMPLIANCE SUMMARY (All Time) */}
                                <td className="py-3.5 px-4">
                                  {isSingleCycle ? (
                                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                      {weeks.map((w) => {
                                        if (w.approvedHours === 0) {
                                          return (
                                            <span
                                              key={w.weekNumber}
                                              title={`${w.weekNumber} (${w.dateRangeLabel}): 0h`}
                                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-400 font-mono text-[11px]"
                                            >
                                              {w.weekNumber}: 0h
                                            </span>
                                          );
                                        }
                                        if (!w.isOverCap) {
                                          return (
                                            <span
                                              key={w.weekNumber}
                                              title={`${w.weekNumber} (${w.dateRangeLabel}): ${w.approvedHours}h / ${w.weeklyCap}h cap`}
                                              className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[11px] font-medium"
                                            >
                                              {w.weekNumber}: {formatHoursCompact(w.approvedHours)}h
                                            </span>
                                          );
                                        }
                                        return (
                                          <span
                                            key={w.weekNumber}
                                            title={`${w.weekNumber} (${w.dateRangeLabel}): ${w.approvedHours}h (+${formatHoursCompact(w.excessHours)}h over cap)`}
                                            className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 font-mono text-[11px] font-bold"
                                          >
                                            {w.weekNumber}: {formatHoursCompact(w.approvedHours)}h (+
                                            {formatHoursCompact(w.excessHours)}h)
                                          </span>
                                        );
                                      })}
                                      {teacher.priorCycleCarryoverHours != null &&
                                        teacher.priorCycleCarryoverHours > 0 && (
                                          <span
                                            title="Prior-cycle classes settled in this billing cycle (checked against their own calendar weeks)"
                                            className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-mono text-[11px] font-medium whitespace-nowrap"
                                          >
                                            Prior: {formatHoursCompact(teacher.priorCycleCarryoverHours)}h
                                          </span>
                                        )}
                                    </div>
                                  ) : (
                                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                      <span
                                        title={
                                          teacher.peakWeekLabel
                                            ? `Highest single calendar week: ${teacher.peakWeekLabel}`
                                            : 'Highest single calendar week'
                                        }
                                        className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 font-mono text-[11px] font-semibold tabular-nums"
                                      >
                                        Peak: {peakHrs.toFixed(1)}h/wk
                                      </span>
                                      {teacher.overCapWeeksCount > 0 ? (
                                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 font-mono text-[11px] font-bold tabular-nums">
                                          {teacher.overCapWeeksCount}{' '}
                                          {teacher.overCapWeeksCount === 1 ? 'wk' : 'wks'} over cap (+
                                          {formatHoursCompact(teacher.totalOverCapHours)}h)
                                        </span>
                                      ) : (
                                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[11px] font-medium">
                                          0 wks over cap
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>

                                <td className="py-3.5 px-3 text-center font-mono font-bold text-emerald-700 whitespace-nowrap tabular-nums">
                                  {teacher.approvedHours.toFixed(1)} hrs
                                </td>

                                <td className="py-3.5 px-3 text-center">
                                  {teacher.totalOverCapHours > 0 ? (
                                    <div className="inline-flex flex-col items-center">
                                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-300 font-mono text-[11px] font-bold whitespace-nowrap tabular-nums">
                                        +{teacher.totalOverCapHours.toFixed(1)} hrs
                                      </span>
                                      <span className="text-[10px] text-amber-700 font-medium mt-0.5 whitespace-nowrap">
                                        {teacher.overCapWeeksCount}{' '}
                                        {teacher.overCapWeeksCount === 1 ? 'wk' : 'wks'} over cap
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-slate-300 font-mono">—</span>
                                  )}
                                </td>

                                <td className="py-3.5 px-3 text-center font-mono text-rose-700 font-medium tabular-nums">
                                  {teacher.rejectedCount > 0 ? teacher.rejectedCount : '—'}
                                </td>
                                <td className="py-3.5 px-4 text-right font-mono font-extrabold text-[#540225] whitespace-nowrap tabular-nums">
                                  IQD {teacher.totalEarnedIQD.toLocaleString()}
                                </td>
                              </tr>

                              {/* CLICK-TO-EXPAND WEEKLY DETAIL DRAWER */}
                              {isExpanded && (
                                <tr className="bg-slate-50/70 border-b border-slate-200">
                                  <td colSpan={9} className="p-4 pt-1 pb-4">
                                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 border-b border-slate-100 pb-2.5">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <Calendar className="w-4 h-4 text-[#540225]" />
                                          <span className="font-bold text-slate-800 text-xs">
                                            {isSingleCycle
                                              ? `Cycle Weekly Breakdown (W1–W${weeks.length})`
                                              : 'Per-Calendar-Week Compliance Breakdown'}
                                          </span>
                                          <span className="text-[11px] text-slate-400 font-mono">
                                            ({teacher.name} • Cap: {teacher.maxWeeklyHours} hrs/wk)
                                          </span>
                                        </div>
                                        <div>
                                          {teacher.totalOverCapHours > 0 ? (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 border border-amber-300 font-mono text-[11px] font-bold">
                                              Over-Cap: +{teacher.totalOverCapHours.toFixed(1)} hrs (
                                              {teacher.overCapWeeksCount}{' '}
                                              {teacher.overCapWeeksCount === 1 ? 'week' : 'weeks'})
                                            </span>
                                          ) : (
                                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[11px] font-semibold">
                                              Full Compliance • Within Cap All Calendar Weeks
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      {isSingleCycle ? (
                                        <>
                                          <div
                                            className={`grid grid-cols-1 sm:grid-cols-2 ${gridColsClass} gap-3`}
                                          >
                                            {weeks.map((w) => {
                                              const hasHours = w.approvedHours > 0;
                                              const uniqueCourseCodes = Array.from(
                                                new Set((w.courses || []).map((c) => c.code))
                                              ).filter(Boolean);

                                              return (
                                                <div
                                                  key={w.weekNumber}
                                                  className={`rounded-lg border p-3 flex flex-col justify-between ${
                                                    w.isOverCap
                                                      ? 'bg-amber-50/40 border-amber-300 ring-1 ring-amber-300/60'
                                                      : hasHours
                                                      ? 'bg-white border-emerald-200'
                                                      : 'bg-slate-50/60 border-slate-200 text-slate-400'
                                                  }`}
                                                >
                                                  <div>
                                                    <div className="flex items-center justify-between mb-1.5">
                                                      <span className="font-bold font-mono text-xs text-slate-900">
                                                        {w.weekNumber}
                                                      </span>
                                                      <span className="text-[10px] font-mono font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                                        {w.dateRangeLabel}
                                                      </span>
                                                    </div>

                                                    {hasHours ? (
                                                      <div>
                                                        <div className="flex items-baseline gap-1.5">
                                                          <span
                                                            className={`text-base font-extrabold font-mono ${
                                                              w.isOverCap ? 'text-amber-900' : 'text-slate-900'
                                                            }`}
                                                          >
                                                            {w.approvedHours.toFixed(1)} hrs
                                                          </span>
                                                          <span className="text-[11px] font-mono text-slate-500">
                                                            / {w.weeklyCap.toFixed(1)}h cap
                                                          </span>
                                                        </div>
                                                        <div className="text-[11px] text-slate-700 mt-1.5 font-medium">
                                                          Regular:{' '}
                                                          <span className="font-mono font-bold text-slate-900">
                                                            {w.regularHours.toFixed(1)}h
                                                          </span>
                                                          {w.isOverCap && (
                                                            <span className="ml-1 text-amber-800 font-bold">
                                                              | Over: +{w.excessHours.toFixed(1)}h
                                                            </span>
                                                          )}
                                                        </div>
                                                        <div className="text-[10.5px] text-slate-500 font-mono mt-0.5">
                                                          Theo: {w.theoHours.toFixed(1)}h • Prac:{' '}
                                                          {w.pracHours.toFixed(1)}h
                                                        </div>
                                                      </div>
                                                    ) : (
                                                      <div className="py-2.5">
                                                        <div className="text-sm font-bold font-mono text-slate-400">
                                                          0.0 hrs
                                                        </div>
                                                        <div className="text-[11px] text-slate-400 italic mt-0.5">
                                                          No hours logged
                                                        </div>
                                                      </div>
                                                    )}
                                                  </div>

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

                                          {/* Show prior-cycle carryover calendar weeks cleanly if present */}
                                          {calendarWeeks.some((cw) => cw.isPriorCycleCarryover) && (
                                            <div className="mt-3 pt-3 border-t border-slate-100">
                                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                                                Prior-Cycle Carryover Weeks (Settled in Current Cycle)
                                              </div>
                                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                                {calendarWeeks
                                                  .filter((cw) => cw.isPriorCycleCarryover)
                                                  .map((cw) => (
                                                    <div
                                                      key={cw.startDate}
                                                      className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px]"
                                                    >
                                                      <div className="flex items-center justify-between font-mono text-[10px] text-slate-600 mb-1">
                                                        <span className="font-bold">{cw.dateRangeLabel}</span>
                                                        <span>Prior Cycle</span>
                                                      </div>
                                                      <div className="font-mono font-bold text-slate-900">
                                                        {cw.approvedHours.toFixed(1)} hrs{' '}
                                                        {cw.isOverCap && (
                                                          <span className="text-amber-700">
                                                            (+{cw.excessHours.toFixed(1)}h)
                                                          </span>
                                                        )}
                                                      </div>
                                                    </div>
                                                  ))}
                                              </div>
                                            </div>
                                          )}
                                        </>
                                      ) : (
                                        /* All-Time Mode: Chronological Individual Calendar Weeks (NEVER merged across months) */
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                          {calendarWeeks.length === 0 ? (
                                            <div className="col-span-full text-xs text-slate-400 py-4 text-center">
                                              No approved weekly sessions recorded.
                                            </div>
                                          ) : (
                                            calendarWeeks.map((cw) => {
                                              const uniqueCourseCodes = Array.from(
                                                new Set((cw.courses || []).map((c) => c.code))
                                              ).filter(Boolean);
                                              return (
                                                <div
                                                  key={cw.startDate}
                                                  className={`rounded-lg border p-3 flex flex-col justify-between ${
                                                    cw.isOverCap
                                                      ? 'bg-amber-50/40 border-amber-300 ring-1 ring-amber-300/60'
                                                      : 'bg-white border-slate-200'
                                                  }`}
                                                >
                                                  <div>
                                                    <div className="flex items-center justify-between mb-1.5">
                                                      <span className="font-bold font-mono text-[11px] text-slate-900">
                                                        {cw.dateRangeLabel}
                                                      </span>
                                                      <span className="text-[10px] font-mono text-slate-400">
                                                        {cw.startDate.slice(0, 4)}
                                                      </span>
                                                    </div>
                                                    <div className="flex items-baseline gap-1.5">
                                                      <span
                                                        className={`text-base font-extrabold font-mono ${
                                                          cw.isOverCap ? 'text-amber-900' : 'text-slate-900'
                                                        }`}
                                                      >
                                                        {cw.approvedHours.toFixed(1)} hrs
                                                      </span>
                                                      <span className="text-[11px] font-mono text-slate-500">
                                                        / {cw.weeklyCap.toFixed(1)}h cap
                                                      </span>
                                                    </div>
                                                    <div className="text-[11px] text-slate-700 mt-1 font-medium">
                                                      Regular:{' '}
                                                      <span className="font-mono font-bold">
                                                        {cw.regularHours.toFixed(1)}h
                                                      </span>
                                                      {cw.isOverCap && (
                                                        <span className="ml-1 text-amber-800 font-bold">
                                                          | Over: +{cw.excessHours.toFixed(1)}h
                                                        </span>
                                                      )}
                                                    </div>
                                                    <div className="text-[10.5px] text-slate-500 font-mono mt-0.5">
                                                      Theo: {cw.theoHours.toFixed(1)}h • Prac:{' '}
                                                      {cw.pracHours.toFixed(1)}h
                                                    </div>
                                                  </div>
                                                  {uniqueCourseCodes.length > 0 && (
                                                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex flex-wrap gap-1">
                                                      {uniqueCourseCodes.map((code) => (
                                                        <span
                                                          key={code}
                                                          className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 font-mono text-[10px] font-bold"
                                                        >
                                                          {code}
                                                        </span>
                                                      ))}
                                                    </div>
                                                  )}
                                                </div>
                                              );
                                            })
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                    {!loading && sortedTeachers.length > 0 && (
                      <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-900">
                        <tr>
                          <td colSpan={5} className="py-3 px-4 text-xs uppercase tracking-wider text-slate-600">
                            Grand Total ({sortedTeachers.length} Faculty Members)
                          </td>
                          <td className="py-3 px-3 text-center font-mono text-emerald-700 tabular-nums">
                            {teacherTotals.hours.toFixed(1)} hrs
                          </td>
                          <td className="py-3 px-3 text-center font-mono text-amber-800 tabular-nums">
                            {teacherTotals.overCapHours > 0
                              ? `+${teacherTotals.overCapHours.toFixed(1)}h (${teacherTotals.overCapWeeks}w)`
                              : '—'}
                          </td>
                          <td className="py-3 px-3 text-center font-mono text-rose-700 tabular-nums">
                            {teacherTotals.rejected > 0 ? teacherTotals.rejected : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-[#540225] tabular-nums whitespace-nowrap">
                            IQD {teacherTotals.payout.toLocaleString()}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}

              {/* TAB 3: Course & Stage Breakdown */}
              {activeTab === 'courses' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wider text-[11px] border-b border-slate-200">
                      <tr>
                        <SortableHeader
                          label="Course Code & Title"
                          sortKey="courseCode"
                          sortConfig={courseSortConfig}
                          onSort={requestCourseSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Department"
                          sortKey="department"
                          sortConfig={courseSortConfig}
                          onSort={requestCourseSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Stage"
                          sortKey="stage"
                          sortConfig={courseSortConfig}
                          onSort={requestCourseSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Sessions"
                          sortKey="sessionsCount"
                          sortConfig={courseSortConfig}
                          onSort={requestCourseSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Theo / Prac"
                          sortKey="theoreticalHours"
                          sortConfig={courseSortConfig}
                          onSort={requestCourseSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Total Hours"
                          sortKey="totalHours"
                          sortConfig={courseSortConfig}
                          onSort={requestCourseSort}
                          align="center"
                          className="py-3 px-3"
                        />
                        <SortableHeader
                          label="Cost (IQD)"
                          sortKey="totalCostIQD"
                          sortConfig={courseSortConfig}
                          onSort={requestCourseSort}
                          align="right"
                          className="py-3 px-4"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loading ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-400">
                            Loading course analytics...
                          </td>
                        </tr>
                      ) : sortedCourses.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-400">
                            No courses found for the specified period.
                          </td>
                        </tr>
                      ) : (
                        sortedCourses.map((course) => (
                          <tr key={course.courseCode} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3.5 px-4">
                              <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 font-mono font-bold text-[10px] text-slate-800 border border-slate-200 mr-2">
                                {course.courseCode}
                              </span>
                              <span className="font-bold text-slate-900">{course.courseName}</span>
                            </td>
                            <td className="py-3.5 px-4 text-slate-600">{course.department}</td>
                            <td className="py-3.5 px-3 text-center font-medium text-slate-700">
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold border border-slate-200">
                                {course.stage}
                              </span>
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono font-medium text-slate-700 tabular-nums">
                              {course.sessionsCount}
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono text-[11px] text-slate-500 tabular-nums">
                              <span className="text-[#540225] font-semibold">
                                {course.theoreticalHours.toFixed(1)}h
                              </span>{' '}
                              /{' '}
                              <span className="text-slate-700 font-semibold">
                                {course.practicalHours.toFixed(1)}h
                              </span>
                            </td>
                            <td className="py-3.5 px-3 text-center font-mono font-bold text-[#0b1c30] tabular-nums">
                              {course.totalHours.toFixed(1)} hrs
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-bold text-[#540225] tabular-nums whitespace-nowrap">
                              IQD {course.totalCostIQD.toLocaleString()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {!loading && sortedCourses.length > 0 && (
                      <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-900">
                        <tr>
                          <td colSpan={3} className="py-3 px-4 text-xs uppercase tracking-wider text-slate-600">
                            Grand Total ({sortedCourses.length} Courses)
                          </td>
                          <td className="py-3 px-3 text-center font-mono tabular-nums">
                            {courseTotals.sessions}
                          </td>
                          <td className="py-3 px-3 text-center font-mono text-[11px] tabular-nums">
                            {courseTotals.theo.toFixed(1)}h / {courseTotals.prac.toFixed(1)}h
                          </td>
                          <td className="py-3 px-3 text-center font-mono tabular-nums">
                            {courseTotals.hours.toFixed(1)} hrs
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-[#540225] tabular-nums whitespace-nowrap">
                            IQD {courseTotals.costIQD.toLocaleString()}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </div>
          </div>
        </main>

        {/* ══════════════════════ FORMAL A4 OFFICIAL PRINT LAYOUT (@media print) ══════════════════════ */}
        <div className="hidden print:block official-government-report w-full bg-white text-[#0f172a] p-0">
          {/* Formal A4 TIU Executive Header */}
          <div className="flex items-start justify-between border-b-2 border-[#540225] pb-2.5 mb-3">
            <div className="flex items-center gap-3">
              <img
                src={TIU_LOGO_URL}
                alt="TIU Crest"
                className="w-12 h-12 object-contain rounded shrink-0"
              />
              <div>
                <div className="text-[13px] font-extrabold text-[#540225] uppercase tracking-wide leading-tight">
                  Tishk International University • Sulaimani Campus
                </div>
                <div className="text-[11px] text-slate-900 font-bold leading-snug mt-0.5">
                  Official Extra Hours &amp; Remuneration Executive Report
                </div>
                <div className="text-[8.5px] text-slate-600 font-medium mt-0.5">
                  Central Academic Affairs &amp; Finance Directorate • Prepared by {user?.name || 'Administration'}
                </div>
              </div>
            </div>

            <table className="border-collapse text-[8px] border border-slate-300 bg-slate-50 shrink-0">
              <tbody>
                <tr className="border-b border-slate-200">
                  <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">
                    Ref No:
                  </td>
                  <td className="py-0.5 px-2 font-mono font-semibold text-slate-900">
                    {printMeta.refNo || `TIU-FIN-${new Date().getFullYear()}`}
                  </td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">
                    Generated:
                  </td>
                  <td className="py-0.5 px-2 font-semibold text-slate-900">{printMeta.timestamp}</td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">
                    Accounting Window:
                  </td>
                  <td className="py-0.5 px-2 font-semibold text-slate-900">
                    {periodDisplayInfo.badge} — {periodDisplayInfo.dateRange}
                  </td>
                </tr>
                <tr className="border-b border-slate-200">
                  <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">
                    Active Filters:
                  </td>
                  <td className="py-0.5 px-2 font-semibold text-slate-900">{activeFiltersSummaryText}</td>
                </tr>
                <tr>
                  <td className="py-0.5 px-2 font-bold text-slate-600 border-r border-slate-300 whitespace-nowrap">
                    Exchange Rate:
                  </td>
                  <td className="py-0.5 px-2 font-semibold text-slate-900">
                    {liveIqdPer100.toLocaleString()} IQD / $100 USD ({liveIqdPerUsd.toLocaleString()} IQD/$1)
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Section I: Executive Financial & Liability Pipeline Summary */}
          <div className="page-break-avoid mb-3">
            <div className="bg-[#540225] text-white px-2.5 py-1 text-[8.5px] font-extrabold uppercase mb-1 rounded-xs tracking-wide">
              Section I: Executive Financial &amp; Liability Pipeline Summary
            </div>
            <table className="w-full border-collapse border border-slate-300 text-[8.5px]">
              <tbody>
                <tr>
                  <td className="border border-slate-300 p-1.5 bg-slate-50 w-1/4">
                    <span className="block text-[7px] font-bold text-slate-500 uppercase">
                      Total Approved Hours
                    </span>
                    <span className="text-[10.5px] font-extrabold text-slate-900">
                      {(kpis?.totalApprovedHours || 0).toFixed(1)} hrs
                    </span>
                    <div className="text-[7.5px] text-slate-600">
                      Theo: {(kpis?.theoreticalHours || 0).toFixed(1)}h | Prac:{' '}
                      {(kpis?.practicalHours || 0).toFixed(1)}h
                    </div>
                  </td>
                  <td className="border border-slate-300 p-1.5 bg-slate-50 w-1/4">
                    <span className="block text-[7px] font-bold text-slate-500 uppercase">
                      Total Financial Liability
                    </span>
                    <span className="text-[10.5px] font-extrabold text-slate-900">
                      IQD {(kpis?.totalCostIQD || 0).toLocaleString()}
                    </span>
                    <div className="text-[7.5px] text-slate-600">
                      ≈ ${(kpis?.totalCostUSD || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} USD
                    </div>
                  </td>
                  <td className="border border-slate-300 p-1.5 bg-slate-50 w-1/4">
                    <span className="block text-[7px] font-bold text-slate-500 uppercase">
                      Claims Audit &amp; Cap Compliance
                    </span>
                    <span className="text-[10.5px] font-extrabold text-slate-900">
                      {kpis?.approvalRatePercent || 0}% Approved
                    </span>
                    <div className="text-[7.5px] text-slate-600">
                      {kpis?.overCapCount || 0} Over-Cap Calendar Wks
                    </div>
                  </td>
                  <td className="border border-slate-300 p-1.5 bg-slate-50 w-1/4">
                    <span className="block text-[7px] font-bold text-slate-500 uppercase">
                      Top Utilizing Department
                    </span>
                    <span className="text-[9.5px] font-extrabold text-slate-900 leading-tight block">
                      {kpis?.topDepartment?.name || 'N/A'}
                    </span>
                    <div className="text-[7.5px] text-slate-600">
                      {kpis?.topDepartment?.hoursSharePercent || 0}% of total hours
                    </div>
                  </td>
                </tr>
                <tr>
                  <td className="border border-slate-300 p-1.5">
                    <span className="block text-[7px] font-bold text-emerald-800 uppercase">
                      Paid / Sealed ({pipeline.paid.count})
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      IQD {pipeline.paid.costIQD.toLocaleString()}
                    </span>
                  </td>
                  <td className="border border-slate-300 p-1.5">
                    <span className="block text-[7px] font-bold text-amber-800 uppercase">
                      Approved Unpaid ({pipeline.approvedUnpaid.count})
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      IQD {pipeline.approvedUnpaid.costIQD.toLocaleString()}
                    </span>
                  </td>
                  <td className="border border-slate-300 p-1.5">
                    <span className="block text-[7px] font-bold text-slate-600 uppercase">
                      Pending Review ({pipeline.pending.count})
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      IQD {pipeline.pending.costIQD.toLocaleString()}
                    </span>
                  </td>
                  <td className="border border-slate-300 p-1.5">
                    <span className="block text-[7px] font-bold text-rose-800 uppercase">
                      Rejected ({pipeline.rejected.count})
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      IQD {pipeline.rejected.costIQD.toLocaleString()}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Section II: Departmental Financial Liability Schedule */}
          <div className="mb-3">
            <div className="bg-[#540225] text-white px-2.5 py-1 text-[8.5px] font-extrabold uppercase mb-1 rounded-xs tracking-wide">
              Section II: Departmental Financial Liability Schedule
            </div>
            <table className="w-full border-collapse border border-slate-300 text-[8px]">
              <thead className="bg-slate-100">
                <tr>
                  <th className="border border-slate-300 p-1 text-center w-6 uppercase">#</th>
                  <th className="border border-slate-300 p-1 text-left uppercase">Department</th>
                  <th className="border border-slate-300 p-1 text-left uppercase">Faculty</th>
                  <th className="border border-slate-300 p-1 text-center uppercase">Claims</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Theo</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Prac</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Total Hrs</th>
                  <th className="border border-slate-300 p-1 text-center uppercase">Over-Cap</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Cost (IQD)</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">USD Equiv.</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Share %</th>
                </tr>
              </thead>
              <tbody>
                {sortedDepartments.map((d, i) => (
                  <tr key={d.departmentId}>
                    <td className="border border-slate-300 p-1 text-center">{i + 1}</td>
                    <td className="border border-slate-300 p-1 font-bold">{d.departmentName}</td>
                    <td className="border border-slate-300 p-1">{d.facultyName}</td>
                    <td className="border border-slate-300 p-1 text-center">{d.claimsCount}</td>
                    <td className="border border-slate-300 p-1 text-right">{d.theoreticalHours.toFixed(1)}</td>
                    <td className="border border-slate-300 p-1 text-right">{d.practicalHours.toFixed(1)}</td>
                    <td className="border border-slate-300 p-1 text-right font-bold">{d.totalHours.toFixed(1)}</td>
                    <td className="border border-slate-300 p-1 text-center">
                      {d.overCapCount > 0 ? d.overCapCount : '—'}
                    </td>
                    <td className="border border-slate-300 p-1 text-right font-bold">
                      IQD {d.totalCostIQD.toLocaleString()}
                    </td>
                    <td className="border border-slate-300 p-1 text-right">${d.totalCostUSD.toFixed(2)}</td>
                    <td className="border border-slate-300 p-1 text-right">{d.budgetSharePercent}%</td>
                  </tr>
                ))}
                <tr className="bg-slate-100 font-extrabold border-t-2 border-slate-900">
                  <td colSpan={3} className="border border-slate-300 p-1 text-right">
                    GRAND TOTAL:
                  </td>
                  <td className="border border-slate-300 p-1 text-center">{deptTotals.claims}</td>
                  <td className="border border-slate-300 p-1 text-right">{deptTotals.theo.toFixed(1)}</td>
                  <td className="border border-slate-300 p-1 text-right">{deptTotals.prac.toFixed(1)}</td>
                  <td className="border border-slate-300 p-1 text-right">{deptTotals.hours.toFixed(1)} hrs</td>
                  <td className="border border-slate-300 p-1 text-center">{deptTotals.overCap}</td>
                  <td className="border border-slate-300 p-1 text-right">
                    IQD {deptTotals.costIQD.toLocaleString()}
                  </td>
                  <td className="border border-slate-300 p-1 text-right">${deptTotals.costUSD.toFixed(2)}</td>
                  <td className="border border-slate-300 p-1 text-right">100.0%</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Section III: Individual Faculty Remuneration & Compliance Ledger */}
          <div className="mb-3">
            <div className="bg-[#540225] text-white px-2.5 py-1 text-[8.5px] font-extrabold uppercase mb-1 rounded-xs tracking-wide">
              Section III: Individual Faculty Remuneration &amp; Weekly Compliance Ledger
            </div>
            <table className="w-full border-collapse border border-slate-300 text-[8px]">
              <thead className="bg-slate-100">
                <tr>
                  <th className="border border-slate-300 p-1 text-center w-5 uppercase">#</th>
                  <th className="border border-slate-300 p-1 text-left uppercase">Staff Member</th>
                  <th className="border border-slate-300 p-1 text-left uppercase">Rank</th>
                  <th className="border border-slate-300 p-1 text-left uppercase">Department</th>
                  <th className="border border-slate-300 p-1 text-center uppercase">Cap</th>
                  <th className="border border-slate-300 p-1 text-center uppercase">
                    {isSingleCycle ? `Weekly Load (W1–W${weeksCount})` : 'Weekly Compliance'}
                  </th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Rate (IQD)</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Hrs</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">Payout (IQD)</th>
                  <th className="border border-slate-300 p-1 text-right uppercase">USD</th>
                </tr>
              </thead>
              <tbody>
                {sortedTeachers.map((t, i) => {
                  const usdEquiv = t.totalEarnedUSD ?? (liveIqdPerUsd > 0 ? t.totalEarnedIQD / liveIqdPerUsd : 0);
                  const weekSummary = isSingleCycle
                    ? [
                        ...(t.weeklyBreakdown || []).map(
                          (w) =>
                            `${w.weekNumber}:${formatHoursCompact(w.approvedHours)}h${
                              w.isOverCap ? '*' : ''
                            }`
                        ),
                        ...(t.priorCycleCarryoverHours && t.priorCycleCarryoverHours > 0
                          ? [`Prior:${formatHoursCompact(t.priorCycleCarryoverHours)}h`]
                          : []),
                      ].join(' | ')
                    : `Peak ${(t.peakWeeklyHours || 0).toFixed(1)}h/wk • ${t.overCapWeeksCount} wk(s) over`;

                  return (
                    <tr key={t.id}>
                      <td className="border border-slate-300 p-1 text-center">{i + 1}</td>
                      <td className="border border-slate-300 p-1 font-bold">{t.name}</td>
                      <td className="border border-slate-300 p-1">{t.academicTitle}</td>
                      <td className="border border-slate-300 p-1">{t.department}</td>
                      <td className="border border-slate-300 p-1 text-center">{t.maxWeeklyHours}h</td>
                      <td className="border border-slate-300 p-1 text-center font-mono text-[7px]">
                        {weekSummary}
                      </td>
                      <td className="border border-slate-300 p-1 text-right">
                        {t.hourlyRateIQD.toLocaleString()}
                      </td>
                      <td className="border border-slate-300 p-1 text-right font-bold">
                        {t.approvedHours.toFixed(1)}
                      </td>
                      <td className="border border-slate-300 p-1 text-right font-bold">
                        IQD {t.totalEarnedIQD.toLocaleString()}
                      </td>
                      <td className="border border-slate-300 p-1 text-right">${usdEquiv.toFixed(2)}</td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-100 font-extrabold border-t-2 border-slate-900">
                  <td colSpan={7} className="border border-slate-300 p-1 text-right">
                    TOTAL PAYROLL DISBURSAL:
                  </td>
                  <td className="border border-slate-300 p-1 text-right">
                    {teacherTotals.hours.toFixed(1)} hrs
                  </td>
                  <td className="border border-slate-300 p-1 text-right">
                    IQD {teacherTotals.payout.toLocaleString()}
                  </td>
                  <td className="border border-slate-300 p-1 text-right">
                    ${(liveIqdPerUsd > 0 ? teacherTotals.payout / liveIqdPerUsd : 0).toFixed(2)}
                  </td>
                </tr>
              </tbody>
            </table>
            <div className="text-[7px] text-slate-500 mt-1 italic">
              * Weekly compliance is evaluated per individual calendar week based on teaching date; asterisk (*) denotes a week exceeding the faculty member&apos;s authorized weekly cap.
            </div>
          </div>

          {/* Section IV: Formal Executive Sign-Off Block */}
          <div className="page-break-avoid mt-4">
            <table className="w-full border-collapse border border-slate-300 text-[8.5px] table-fixed">
              <tbody>
                <tr>
                  <td className="border border-slate-300 p-2 text-center align-top h-20 w-1/3 bg-slate-50">
                    <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-1 mb-6">
                      Verified By
                    </div>
                    <div className="font-bold text-slate-900">Academic Coordinator</div>
                    <div className="text-[7.5px] text-slate-500">Academic Affairs Office</div>
                  </td>
                  <td className="border border-slate-300 p-2 text-center align-top h-20 w-1/3 bg-slate-50">
                    <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-1 mb-6">
                      Audited &amp; Endorsed By
                    </div>
                    <div className="font-bold text-slate-900">Finance Director</div>
                    <div className="text-[7.5px] text-slate-500">Central Finance &amp; Payroll</div>
                  </td>
                  <td className="border border-slate-300 p-2 text-center align-top h-20 w-1/3 bg-slate-50">
                    <div className="font-extrabold uppercase text-[7.5px] text-slate-600 border-b border-slate-300 pb-1 mb-6">
                      Approved By
                    </div>
                    <div className="font-bold text-slate-900">Vice President</div>
                    <div className="text-[7.5px] text-slate-500">Tishk International University</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
