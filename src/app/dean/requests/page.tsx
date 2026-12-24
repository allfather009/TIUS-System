'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import { createClient } from '@/lib/supabase/client';
import { Faculty, Department, SystemSettings } from '@/types/database';
import { getHierarchyData } from '@/lib/services/hierarchyService';
import { getSystemSettings } from '@/lib/services/systemSettingsService';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  Building2,
  AlertCircle,
  GraduationCap,
  AlertTriangle,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Check,
  Lock,
  Award,
  Eye,
} from 'lucide-react';
import Link from 'next/link';
import { RequestDetailsModal } from '@/components/modals/RequestDetailsModal';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';
import { useTableSort } from '@/hooks/useTableSort';
import {
  getUniversityWeekBounds,
  getPriorCycleClassInfo,
  getActiveTIUPayrollCycle,
  formatPayrollCycleKey,
  parsePayrollCycleKey,
  resolveEffectivePayrollCycleKey,
} from '@/lib/utils';
import { isDeanUser } from '@/lib/utils/roles';

interface DeanTimesheetRow {
  id: string;
  teacher_id: string;
  submitted_by_id: string;
  hod_id?: string | null;
  date: string;
  payroll_cycle?: string | null;
  hours: number;
  status: 'PENDING_DEAN' | 'PENDING_COORDINATOR' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID' | 'EXPIRED';
  expiration_reason?: string | null;
  expired_at?: string | null;
  course_code?: string | null;
  course_activity?: string | null;
  course?: {
    code: string;
    title: string;
    stage?: string;
  } | null;
  session_type?: string | null;
  notes?: string | null;
  department?: string | null;
  department_id?: string | null;
  is_special_condition?: boolean | null;
  special_condition_reason?: string | null;
  rejection_reason?: string | null;
  rejected_by_role?: 'DEAN' | 'COORDINATOR' | null;
  dean_approved_by?: string | null;
  dean_approved_at?: string | null;
  dean_approver?: {
    id: string;
    name: string;
    email: string;
    role?: string;
    academic_title?: string | null;
  } | null;
  was_rejected_by_coordinator?: boolean | null;
  previous_coordinator_rejection_reason?: string | null;
  previous_coordinator_rejected_at?: string | null;
  created_at?: string;
  approved_at?: string | null;
  prior_approved_hours?: number;
  dynamic_weekly_total?: number;
  dynamic_exceeds_cap?: boolean;
  teacher?: {
    id: string;
    name: string;
    email: string;
    role: string;
    academic_title?: string | null;
    max_weekly_hours?: number | null;
    department?: {
      id: string;
      name: string;
      code?: string;
    } | null;
  } | null;
  submitted_by?: {
    id: string;
    name: string;
    email: string;
    role?: string;
    academic_title?: string | null;
  } | null;
}

function checkDeanRowDynamicallyExceedsCap(
  row: DeanTimesheetRow,
  allRows: DeanTimesheetRow[]
): boolean {
  if (row.is_special_condition || row.dynamic_exceeds_cap) return true;
  if (row.status !== 'PENDING_DEAN') return false;

  const teacherId = row.teacher_id || row.teacher?.id;
  if (!teacherId || !row.date) return false;

  const teacherCap = row.teacher?.max_weekly_hours != null ? Number(row.teacher.max_weekly_hours) : 8.0;
  const weekBounds = getUniversityWeekBounds(row.date);

  const priorApproved = allRows
    .filter((other) => {
      if (other.id === row.id) return false;
      const otherTeacherId = other.teacher_id || other.teacher?.id;
      if (otherTeacherId !== teacherId) return false;
      if (!['PENDING_COORDINATOR', 'APPROVED', 'PAID'].includes(other.status)) return false;
      const otherDate = typeof other.date === 'string' ? other.date.split('T')[0] : '';
      return otherDate >= weekBounds.startDate && otherDate <= weekBounds.endDate;
    })
    .reduce((sum, other) => sum + Number(other.hours || 0), 0);

  return (priorApproved + Number(row.hours || 0)) > teacherCap;
}

function getDeanRowPriorCycleInfo(row: {
  date?: string | null;
  status?: string | null;
  payroll_cycle?: string | null;
}) {
  const empty = {
    isPriorCycle: false,
    shortDateLabel: '',
    teachingCycleRange: '',
    settlementCycleRange: '',
    auditLabel: '',
  };
  if (!row.date) return empty;
  const status = String(row.status || '').toUpperCase();
  const isInFlight =
    status === 'PENDING' ||
    status === 'PENDING_DEAN' ||
    status === 'PENDING_COORDINATOR';

  if (isInFlight) {
    const byActive = getPriorCycleClassInfo(row.date, null);
    if (byActive.isPriorCycle) return byActive;
    if (row.payroll_cycle && parsePayrollCycleKey(row.payroll_cycle)) {
      const byStamped = getPriorCycleClassInfo(row.date, row.payroll_cycle);
      return byStamped.isPriorCycle ? byStamped : empty;
    }
    return empty;
  }

  // Approved/Paid or Rejected: only a genuine carryover when explicitly assigned
  // to a payrollCycle later than dateCompleted (never flag legacy historical rows with null payroll_cycle).
  if (row.payroll_cycle && parsePayrollCycleKey(row.payroll_cycle)) {
    const byStamped = getPriorCycleClassInfo(row.date, row.payroll_cycle);
    return byStamped.isPriorCycle ? byStamped : empty;
  }

  return empty;
}

export default function DeanApprovalsQueuePage() {
  const session = useSession();
  const currentRole = session.user?.role || session.role || 'TEACHER';
  const isSuper =
    session.isSuperAdmin ||
    currentRole === 'SUPER_ADMIN' ||
    (session.hasRole?.('SUPER_ADMIN') ?? false);
  const canReviewDeanRequests =
    isSuper || (session.hasPermission?.('can_review_dean_requests') ?? false);
  const canViewAllDepartments =
    isSuper || (session.hasPermission?.('can_view_all_departments') ?? false);
  const isDeanAuthority =
    isDeanUser(session.user) ||
    currentRole === 'DEAN' ||
    (session.hasRole?.('DEAN') ?? false);
  const isCoordinatorAuthority =
    currentRole === 'COORDINATOR' ||
    (session.hasRole?.('COORDINATOR') ?? false);

  // Faculties & System Settings State
  const [faculties, setFaculties] = useState<Faculty[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [systemSettings, setSystemSettings] = useState<SystemSettings | null>(null);
  const [selectedFacultyId, setSelectedFacultyId] = useState<string>('');
  const [hierarchyLoaded, setHierarchyLoaded] = useState(false);
  
  // Requests Data State
  const [requests, setRequests] = useState<DeanTimesheetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());

  // Filter & Search
  const [activeTab, setActiveTab] = useState<'PENDING' | 'ENDORSED' | 'REJECTED' | 'ALL'>('PENDING');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>('ALL');
  const activeTIUCycle = useMemo(() => getActiveTIUPayrollCycle(), []);
  const activeCycleKey = useMemo(
    () => formatPayrollCycleKey(activeTIUCycle.startDate, activeTIUCycle.endDate),
    [activeTIUCycle]
  );
  const [selectedCycleId, setSelectedCycleId] = useState<string>(() => {
    const c = getActiveTIUPayrollCycle();
    return formatPayrollCycleKey(c.startDate, c.endDate);
  });
  const [expandedWarningId, setExpandedWarningId] = useState<string | null>(null);

  // Details Modal State
  const [selectedDetailClaim, setSelectedDetailClaim] = useState<DeanTimesheetRow | null>(null);

  // Rejection Modal State
  const [rejectionModal, setRejectionModal] = useState<{
    isOpen: boolean;
    row: DeanTimesheetRow | null;
    reason: string;
    submitting: boolean;
  }>({
    isOpen: false,
    row: null,
    reason: '',
    submitting: false,
  });

  // Toast
  const [toastMessage, setToastMessage] = useState<{
    title: string;
    desc: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);

  const showToast = (title: string, desc: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToastMessage({ title, desc, type });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // 1. Initial Load of Faculties & Settings
  useEffect(() => {
    async function init() {
      try {
        const [hierarchy, sys] = await Promise.all([
          getHierarchyData(),
          getSystemSettings(),
        ]);
        setFaculties(hierarchy.faculties || []);
        setDepartments(hierarchy.departments || []);
        setSystemSettings(sys);
      } catch (err) {
        console.error('[Dean Approvals] Error initializing:', err);
      } finally {
        setHierarchyLoaded(true);
      }
    }
    init();
  }, []);

  // Determine authorized faculties for current user under unified access matrix
  const authorizedFaculties = useMemo(() => {
    if (!canReviewDeanRequests) return [];
    if (isSuper) return faculties;
    if (isDeanAuthority && !canViewAllDepartments) {
      const managedId = session.user?.managed_faculty_id;
      return faculties.filter(
        (f) => f.id === managedId || (Boolean(session.user?.id) && f.dean_user_id === session.user?.id)
      );
    }
    if (isCoordinatorAuthority && !isDeanAuthority && !canViewAllDepartments) {
      if (
        systemSettings?.acting_dean_coverage_enabled &&
        Array.isArray(systemSettings?.acting_dean_covered_faculty_ids)
      ) {
        return faculties.filter((f) =>
          systemSettings.acting_dean_covered_faculty_ids!.includes(f.id)
        );
      }
      return [];
    }
    if (canViewAllDepartments) {
      return faculties;
    }

    // Other granted roles (e.g. VICE_DEAN, IT_ADMIN, HOD, TEACHER) without global dept scope:
    // resolve faculty strictly from user's department_id / department_ids / managed_department_ids
    const userDeptIds = new Set<string>(
      [
        session.user?.department_id,
        ...(Array.isArray(session.user?.department_ids) ? session.user!.department_ids : []),
        ...(Array.isArray(session.user?.managed_department_ids)
          ? session.user!.managed_department_ids
          : []),
      ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    );
    if (userDeptIds.size === 0) return [];
    const allowedFacultyIds = new Set<string>();
    departments.forEach((d) => {
      if (userDeptIds.has(d.id) && d.faculty_id) {
        allowedFacultyIds.add(d.faculty_id);
      }
    });
    return faculties.filter((f) => allowedFacultyIds.has(f.id));
  }, [
    canReviewDeanRequests,
    isSuper,
    faculties,
    departments,
    isDeanAuthority,
    isCoordinatorAuthority,
    canViewAllDepartments,
    session.user,
    systemSettings,
  ]);

  // Keep selectedFacultyId strictly within authorizedFaculties
  useEffect(() => {
    if (!hierarchyLoaded) return;
    if (authorizedFaculties.length === 0) {
      if (selectedFacultyId) setSelectedFacultyId('');
      return;
    }
    if (!selectedFacultyId || !authorizedFaculties.some((f) => f.id === selectedFacultyId)) {
      const preferred =
        authorizedFaculties.find(
          (f) =>
            f.id === session.user?.managed_faculty_id ||
            (Boolean(session.user?.id) && f.dean_user_id === session.user?.id)
        ) || authorizedFaculties[0];
      setSelectedFacultyId(preferred.id);
    }
  }, [hierarchyLoaded, authorizedFaculties, selectedFacultyId, session.user?.id, session.user?.managed_faculty_id]);

  const activeFaculty = useMemo(() => {
    return faculties.find((f) => f.id === selectedFacultyId) || null;
  }, [faculties, selectedFacultyId]);

  // Scoped departments belonging strictly to the Dean's selected faculty
  const facultyDepartments = useMemo(() => {
    if (!selectedFacultyId) return [];
    const facultyNameLower = (activeFaculty?.name || '').trim().toLowerCase();
    return departments
      .filter((d) => {
        if (d.faculty_id && d.faculty_id === selectedFacultyId) return true;
        if (facultyNameLower && d.faculty && d.faculty.trim().toLowerCase() === facultyNameLower) {
          return true;
        }
        return false;
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }, [departments, selectedFacultyId, activeFaculty]);

  const departmentFilterOptions: CustomSelectOption[] = useMemo(
    () => [
      { value: 'ALL', label: 'All Departments' },
      ...facultyDepartments.map((d) => ({
        value: d.id,
        label: d.name,
      })),
    ],
    [facultyDepartments]
  );

  // Cycle filter options: Active Cycle (default), All Cycles, then available historical cycles newest-first
  const cycleFilterOptions: CustomSelectOption[] = useMemo(() => {
    const historicalKeys = new Set<string>();
    for (const r of requests) {
      if (r.status === 'EXPIRED') continue;
      const key = resolveEffectivePayrollCycleKey(r);
      if (key && key !== activeCycleKey && parsePayrollCycleKey(key)) {
        historicalKeys.add(key);
      }
    }

    const sortedHistorical = Array.from(historicalKeys).sort((a, b) => b.localeCompare(a));

    return [
      { value: activeCycleKey, label: `Active Cycle: ${activeTIUCycle.rangeLabel}` },
      { value: 'ALL', label: 'All Cycles' },
      ...sortedHistorical.map((key) => {
        const parsed = parsePayrollCycleKey(key);
        return {
          value: key,
          label: parsed ? parsed.rangeLabel : key,
        };
      }),
    ];
  }, [requests, activeCycleKey, activeTIUCycle.rangeLabel]);

  // Reset department filter when switching faculty
  useEffect(() => {
    setSelectedDepartmentId('ALL');
  }, [selectedFacultyId]);

  // Is Coordinator acting as Dean for this faculty?
  const isActingCoverageActive = useMemo(() => {
    if (!isCoordinatorAuthority) return false;
    return (
      systemSettings?.acting_dean_coverage_enabled === true &&
      Array.isArray(systemSettings?.acting_dean_covered_faculty_ids) &&
      systemSettings.acting_dean_covered_faculty_ids.includes(selectedFacultyId)
    );
  }, [isCoordinatorAuthority, systemSettings, selectedFacultyId]);

  useEffect(() => {
    if (hierarchyLoaded && !selectedFacultyId) {
      setLoading(false);
    }
  }, [hierarchyLoaded, selectedFacultyId]);

  const hasAccess = isSuper || (canReviewDeanRequests && authorizedFaculties.length > 0);

  // 2. Fetch requests for selected faculty
  const loadRequests = useCallback(async (silent = false) => {
    if (!hasAccess || !selectedFacultyId) return;
    if (!silent) setLoading(true);

    try {
      const res = await fetch(`/api/requests?faculty_id=${selectedFacultyId}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setRequests(json.data as DeanTimesheetRow[]);
      }
    } catch (err) {
      console.error('[Dean Approvals] Error loading requests:', err);
      if (!silent) showToast('Data Error', 'Unable to fetch claims for this faculty.', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [hasAccess, selectedFacultyId]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  // Real-time updates subscription
  const realtimeDebounceRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (!hasAccess || !selectedFacultyId) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`dean-realtime-${selectedFacultyId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'timesheets' },
        () => {
          if (realtimeDebounceRef.current) clearTimeout(realtimeDebounceRef.current);
          realtimeDebounceRef.current = setTimeout(() => {
            loadRequests(true);
          }, 350);
        }
      )
      .subscribe();

    return () => {
      if (realtimeDebounceRef.current) clearTimeout(realtimeDebounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [selectedFacultyId, loadRequests]);

  // 3. Base Scope (Department + Cycle filters; excludes obsolete EXPIRED records so tabs reconcile 1-to-1)
  const scopedRequests = useMemo(() => {
    const selectedDept =
      selectedDepartmentId !== 'ALL'
        ? facultyDepartments.find((d) => d.id === selectedDepartmentId) || null
        : null;
    const selectedDeptNameLower = (selectedDept?.name || '').trim().toLowerCase();

    return requests.filter((r) => {
      // Only include active workflow statuses so Pending + Endorsed + Rejected = All Claims
      if (
        !['PENDING_DEAN', 'PENDING_COORDINATOR', 'APPROVED', 'PAID', 'REJECTED'].includes(r.status)
      ) {
        return false;
      }

      // Department filter
      if (selectedDepartmentId !== 'ALL') {
        const rowDeptId = r.department_id || r.teacher?.department?.id || '';
        const rowDeptName = (r.department || r.teacher?.department?.name || '').trim().toLowerCase();
        const matchesId = rowDeptId === selectedDepartmentId;
        const matchesName = Boolean(selectedDeptNameLower && rowDeptName === selectedDeptNameLower);
        if (!matchesId && !matchesName) return false;
      }

      // Cycle filter (by payrollCycle, falling back to cycle containing dateCompleted)
      if (selectedCycleId !== 'ALL') {
        if (selectedCycleId === activeCycleKey) {
          // Currently pending claims always surface under the active cycle
          if (r.status === 'PENDING_DEAN') return true;
          if (r.status === 'PENDING_COORDINATOR' && (!r.payroll_cycle || r.payroll_cycle === activeCycleKey)) {
            return true;
          }
          return resolveEffectivePayrollCycleKey(r) === activeCycleKey;
        }
        // Historical cycle selection
        if (r.status === 'PENDING_DEAN') return false;
        return resolveEffectivePayrollCycleKey(r) === selectedCycleId;
      }

      return true;
    });
  }, [requests, selectedDepartmentId, facultyDepartments, selectedCycleId, activeCycleKey]);

  // 3b. Dynamic Tab Counts (reflect active Department & Cycle filters; Pending + Endorsed + Rejected = All)
  const counts = useMemo(() => {
    const pending = scopedRequests.filter((r) => r.status === 'PENDING_DEAN').length;
    const endorsed = scopedRequests.filter(
      (r) => r.status === 'PENDING_COORDINATOR' || r.status === 'APPROVED' || r.status === 'PAID'
    ).length;
    const rejected = scopedRequests.filter((r) => r.status === 'REJECTED').length;

    return {
      all: pending + endorsed + rejected,
      pending,
      endorsed,
      rejected,
    };
  }, [scopedRequests]);

  // 4. Filtered Requests (Tab + Search applied on top of Department + Cycle scope)
  const filteredRequests = useMemo(() => {
    return scopedRequests.filter((req) => {
      // Tab filter
      if (activeTab === 'PENDING' && req.status !== 'PENDING_DEAN') return false;
      if (activeTab === 'ENDORSED') {
        if (!['PENDING_COORDINATOR', 'APPROVED', 'PAID'].includes(req.status)) return false;
      }
      if (activeTab === 'REJECTED') {
        if (req.status !== 'REJECTED') return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const teacherName = req.teacher?.name?.toLowerCase() || '';
        const submitterName = req.submitted_by?.name?.toLowerCase() || '';
        const course = (req.course?.code || req.course_code || '').toLowerCase();
        const courseTitle = (req.course?.title || req.course_activity || '').toLowerCase();
        const dept = (req.department || req.teacher?.department?.name || '').toLowerCase();
        return (
          teacherName.includes(q) ||
          submitterName.includes(q) ||
          course.includes(q) ||
          courseTitle.includes(q) ||
          dept.includes(q)
        );
      }

      return true;
    });
  }, [scopedRequests, activeTab, searchQuery]);

  // 4b. Smart Default & Column Sorting (FIFO oldest-first on Pending, newest-first on other tabs)
  const deanSortComparators = useMemo(
    () => ({
      faculty: {
        accessor: (r: DeanTimesheetRow) => r.teacher?.name || '',
        type: 'string' as const,
      },
      course: {
        accessor: (r: DeanTimesheetRow) => r.course?.code || r.course_code || '',
        type: 'string' as const,
      },
      hours: {
        accessor: (r: DeanTimesheetRow) => Number(r.hours),
        type: 'number' as const,
      },
      department: {
        accessor: (r: DeanTimesheetRow) => r.department || r.teacher?.department?.name || '',
        type: 'string' as const,
      },
      date: {
        accessor: (r: DeanTimesheetRow) => r.date,
        tieBreaker: (r: DeanTimesheetRow) => r.created_at,
        type: 'date' as const,
      },
      created: {
        accessor: (r: DeanTimesheetRow) => r.created_at || r.date,
        tieBreaker: (r: DeanTimesheetRow) => r.date,
        type: 'date' as const,
      },
    }),
    []
  );

  const deanDefaultSort = useMemo(
    () =>
      activeTab === 'PENDING'
        ? { key: 'date' as const, direction: 'asc' as const }
        : { key: 'created' as const, direction: 'desc' as const },
    [activeTab]
  );

  const {
    sortedData: sortedRequests,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: filteredRequests,
    defaultSort: deanDefaultSort,
    comparators: deanSortComparators,
  });

  // 5. Actions: Endorse Claim
  const handleEndorse = async (rowId: string) => {
    if (!canReviewDeanRequests) {
      showToast('Permission Denied', 'You do not have permission to endorse Dean requests.', 'error');
      return;
    }
    setActionLoadingId(rowId);
    try {
      const res = await fetch('/api/requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DEAN_APPROVE',
          ids: [rowId],
          reviewer_id: session.user?.id,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to endorse claim.');
      }

      showToast('Endorsed to Coordinator', 'Claim successfully endorsed and routed to Academic Coordinator.', 'success');
      loadRequests(true);
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        next.delete(rowId);
        return next;
      });
    } catch (err: any) {
      showToast('Endorsement Failed', err?.message || 'Error endorsing claim.', 'error');
    } finally {
      setActionLoadingId(null);
    }
  };

  // Batch Endorse
  const handleBatchEndorse = async () => {
    if (!canReviewDeanRequests) {
      showToast('Permission Denied', 'You do not have permission to endorse Dean requests.', 'error');
      return;
    }
    if (selectedRowIds.size === 0) return;
    setBatchLoading(true);

    try {
      // Exclude claims that were previously rejected by coordinator - those require individual acknowledgment
      const ids = Array.from(selectedRowIds).filter((id) => {
        const r = requests.find((item) => item.id === id);
        return r && !r.was_rejected_by_coordinator && !r.previous_coordinator_rejection_reason;
      });

      if (ids.length === 0) {
        showToast(
          'Individual Review Required',
          'Selected claims were previously rejected by the Coordinator and require individual inspection before re-endorsing.',
          'info'
        );
        setSelectedRowIds(new Set());
        setBatchLoading(false);
        return;
      }

      const res = await fetch('/api/requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DEAN_APPROVE',
          ids,
          reviewer_id: session.user?.id,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Batch endorsement failed.');
      }

      showToast(
        'Batch Endorsed',
        `Successfully endorsed ${ids.length} claim(s) to the Academic Coordinator.`,
        'success'
      );
      setSelectedRowIds(new Set());
      loadRequests(true);
    } catch (err: any) {
      showToast('Batch Error', err?.message || 'Error during batch endorsement.', 'error');
    } finally {
      setBatchLoading(false);
    }
  };

  // Rejection Submit
  const handleRejectSubmit = async () => {
    if (!canReviewDeanRequests) {
      showToast('Permission Denied', 'You do not have permission to reject Dean requests.', 'error');
      return;
    }
    if (!rejectionModal.row) return;
    const reason = rejectionModal.reason.trim();
    if (!reason) {
      showToast('Reason Required', 'Please provide a feedback note explaining the rejection.', 'error');
      return;
    }

    setRejectionModal((prev) => ({ ...prev, submitting: true }));
    try {
      const res = await fetch('/api/requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DEAN_REJECT',
          ids: [rejectionModal.row.id],
          reason,
          reviewer_id: session.user?.id,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to reject claim.');
      }

      showToast('Claim Rejected', 'Feedback recorded and returned to the Head of Department.', 'info');
      setRejectionModal({ isOpen: false, row: null, reason: '', submitting: false });
      loadRequests(true);
    } catch (err: any) {
      showToast('Rejection Failed', err?.message || 'Error rejecting claim.', 'error');
      setRejectionModal((prev) => ({ ...prev, submitting: false }));
    }
  };

  if (hierarchyLoaded && !hasAccess && !loading) {
    return (
      <div className="min-h-screen bg-[#f8f9ff]">
        <Sidebar activeRole={currentRole} />
        <div className="portal-content-offset flex flex-col min-h-screen">
          <Header
            breadcrumbCategory="Academic Executive"
            breadcrumbPage="Dean Approvals Queue"
            activeViewLabel={session.activeViewLabel}
          />
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-slate-200 p-8 text-center">
              <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto mb-4 border border-amber-200">
                <Lock className="w-7 h-7" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 mb-2">Dean Authority Required</h2>
              <p className="text-xs text-slate-500 mb-6 leading-relaxed">
                This queue requires <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">can_review_dean_requests</code> and an authorized faculty jurisdiction (or active Acting Dean Coverage).
              </p>
              <Link
                href="/"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] text-white text-xs font-bold hover:bg-[#721c3b] transition-all"
              >
                Return to Authorized Portal
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeRole={currentRole} />

      <div className="portal-content-offset flex flex-col min-h-screen">
        <Header
          breadcrumbCategory="Academic Executive"
          breadcrumbPage="Dean Approvals Queue"
          activeViewLabel={session.activeViewLabel}
        />

        <main className={`w-full flex-1 ${session.isSimulating ? 'pt-32' : 'pt-24 sm:pt-28'} pb-16 px-3 sm:px-6 lg:px-8`}>
          <div className="max-w-7xl mx-auto space-y-5 pt-2">
            {/* Page Header */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="font-headline text-2xl sm:text-3xl font-bold tracking-tight text-[#0b1c30]">
                    Dean Review &amp; Endorsement Queue
                  </h1>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#540225]/10 text-[#540225] border border-[#540225]/20">
                    Stage 1 Review
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Endorse faculty extra teaching hours claims before final Academic Coordinator clearance.
                </p>
              </div>

              {/* Faculty Selector Pill */}
              <div className="flex items-center gap-2 flex-wrap">
                {isActingCoverageActive && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold shadow-2xs">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                    Acting Dean Coverage Active
                  </span>
                )}

                {authorizedFaculties.length > 1 ? (
                  <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs">
                    <Building2 className="w-4 h-4 text-slate-400" />
                    <span className="text-xs text-slate-500 font-semibold">Faculty:</span>
                    <select
                      value={selectedFacultyId}
                      onChange={(e) => {
                        setSelectedFacultyId(e.target.value);
                        setSelectedRowIds(new Set());
                      }}
                      className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer pr-2"
                    >
                      {authorizedFaculties.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} {f.code ? `(${f.code})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : activeFaculty ? (
                  <div className="inline-flex items-center gap-2 bg-white px-3.5 py-1.5 rounded-xl border border-slate-200 shadow-2xs text-xs font-bold text-slate-800">
                    <Building2 className="w-4 h-4 text-[#540225]" />
                    <span>{activeFaculty.name}</span>
                    {activeFaculty.code && (
                      <span className="font-mono text-[10px] text-slate-400">({activeFaculty.code})</span>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Filter Toolbar: Search, Scoped Department & Cycle Filters, and Status Tabs */}
            <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-100 space-y-3">
              {/* Row 1: Search + Department Filter + Cycle Filter */}
              <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                {/* Search */}
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search faculty name, course, department..."
                    className="w-full h-10 pl-9 pr-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white transition-all"
                  />
                </div>

                {/* Scoped Department Dropdown */}
                <div className="w-full sm:w-56 shrink-0">
                  <label className="sr-only">Filter by Department</label>
                  <CustomSelect
                    value={selectedDepartmentId}
                    onChange={(val) => {
                      setSelectedDepartmentId(val);
                      setSelectedRowIds(new Set());
                    }}
                    options={departmentFilterOptions}
                    placeholder="All Departments"
                    searchable={facultyDepartments.length > 6}
                    triggerClassName="h-10 bg-slate-50 border-slate-200 font-semibold text-xs text-slate-800"
                  />
                </div>

                {/* Billing Cycle Dropdown */}
                <div className="w-full sm:w-64 shrink-0">
                  <label className="sr-only">Filter by Billing Cycle</label>
                  <CustomSelect
                    value={selectedCycleId}
                    onChange={(val) => {
                      setSelectedCycleId(val);
                      setSelectedRowIds(new Set());
                    }}
                    options={cycleFilterOptions}
                    placeholder="Select Cycle..."
                    searchable={false}
                    triggerClassName="h-10 bg-slate-50 border-slate-200 font-semibold text-xs text-slate-800"
                  />
                </div>
              </div>

              {/* Row 2: Unified TIU Burgundy Status Tabs */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setActiveTab('PENDING')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'PENDING'
                      ? 'bg-[#540225] text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Pending Endorsement ({counts.pending})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('ENDORSED')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'ENDORSED'
                      ? 'bg-[#540225] text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Endorsed to Coord. ({counts.endorsed})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('REJECTED')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'REJECTED'
                      ? 'bg-[#540225] text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Rejected ({counts.rejected})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('ALL')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    activeTab === 'ALL'
                      ? 'bg-[#540225] text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  All Claims ({counts.all})
                </button>
              </div>
            </div>

            {/* Claims Table Card */}
            {(() => {
              const showPendingColumn = activeTab === 'PENDING' && sortedRequests.length > 0;
              const eligibleForBatch = showPendingColumn
                ? sortedRequests.filter(
                    (r) => !r.was_rejected_by_coordinator && !r.previous_coordinator_rejection_reason
                  )
                : [];
              const isAllSelected =
                eligibleForBatch.length > 0 &&
                eligibleForBatch.every((r) => selectedRowIds.has(r.id));
              const hasNarrowingFilter =
                searchQuery.trim().length > 0 ||
                selectedDepartmentId !== 'ALL' ||
                (selectedCycleId !== activeCycleKey && selectedCycleId !== 'ALL');

              return (
            <div className="bg-white rounded-2xl shadow-xs border border-slate-100 overflow-hidden">
              {/* Batch Actions Toolbar (Visible in Pending tab when rows exist) */}
              {showPendingColumn && (
                <div className="p-3 px-6 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 text-slate-600 font-medium">
                    <Award className="w-4 h-4 text-[#540225]" />
                    <span>Dean Review &amp; Endorsement Toolbar</span>
                  </div>
                  {selectedRowIds.size > 0 && (
                    <button
                      onClick={handleBatchEndorse}
                      disabled={batchLoading}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-all shadow-2xs cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{batchLoading ? 'Endorsing...' : `Endorse Selected (${selectedRowIds.size})`}</span>
                    </button>
                  )}
                </div>
              )}

              <div className="w-full relative overflow-x-auto max-h-[720px]">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-[#eff4ff] border-b border-slate-200 shadow-2xs">
                    <tr className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                      {showPendingColumn && (
                        <th className="py-3.5 px-4 w-10 text-center">
                          {eligibleForBatch.length > 0 && (
                            <input
                              type="checkbox"
                              checked={isAllSelected}
                              title="Select all standard pending claims"
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRowIds(new Set(eligibleForBatch.map((r) => r.id)));
                                } else {
                                  setSelectedRowIds(new Set());
                                }
                              }}
                              className="rounded border-slate-300 text-[#540225] focus:ring-[#721c3b]/30 cursor-pointer"
                            />
                          )}
                        </th>
                      )}
                      <SortableHeader
                        label="BENEFICIARY FACULTY"
                        sortKey="faculty"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-5 whitespace-nowrap min-w-[200px]"
                      />
                      <SortableHeader
                        label={<>COURSE &amp; STAGE</>}
                        sortKey="course"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap min-w-[200px]"
                      />
                      <SortableHeader
                        label={<>HOURS &amp; SESSION</>}
                        sortKey="hours"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap min-w-[130px]"
                      />
                      <SortableHeader
                        label="DEPARTMENT"
                        sortKey="department"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap min-w-[140px]"
                      />
                      <SortableHeader
                        label="DATE"
                        sortKey="date"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap min-w-[120px]"
                      />
                      <th className="py-3.5 px-6 whitespace-nowrap min-w-[270px] text-right">ENDORSEMENT ACTION</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {sortedRequests.length === 0 ? (
                      <tr>
                        <td
                          colSpan={showPendingColumn ? 7 : 6}
                          className="py-16 text-center text-slate-400"
                        >
                          {activeTab === 'PENDING' && !hasNarrowingFilter ? (
                            <>
                              <CheckCircle2 className="w-10 h-10 text-emerald-500/70 mx-auto mb-2.5" />
                              <p className="font-semibold text-slate-700 text-sm">
                                All caught up — no claims awaiting endorsement in {activeFaculty?.name || 'this faculty'}.
                              </p>
                              <p className="text-[11px] text-slate-400 mt-1">
                                New extra hours submissions from department heads will appear here for Stage 1 review.
                              </p>
                            </>
                          ) : (
                            <>
                              <Award className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                              <p className="font-semibold text-slate-600">
                                No claims match this filter in {activeFaculty?.name || 'this faculty'}.
                              </p>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                Try adjusting your search query, department, or billing cycle filter.
                              </p>
                            </>
                          )}
                        </td>
                      </tr>
                    ) : (
                      sortedRequests.map((row) => {
                        const isPending = row.status === 'PENDING_DEAN';
                        const isDeanSelf =
                          row.teacher?.role === 'DEAN' ||
                          (Array.isArray((row.teacher as any)?.roles) &&
                            (row.teacher as any).roles.includes('DEAN'));
                        const isResubmittedAfterCoord =
                          isPending &&
                          (row.was_rejected_by_coordinator === true ||
                            Boolean(row.previous_coordinator_rejection_reason));
                        const isSelected = selectedRowIds.has(row.id);
                        const isWarningExpanded = expandedWarningId === row.id;

                        return (
                          <React.Fragment key={row.id}>
                            <tr
                              className={`transition-colors ${
                                isSelected ? 'bg-amber-50/50' : 'hover:bg-[#f8f9ff]'
                              }`}
                            >
                              {showPendingColumn && (
                                <td className="py-3.5 px-4 text-center">
                                  {isResubmittedAfterCoord ? (
                                    <span
                                      className="inline-flex items-center justify-center cursor-not-allowed"
                                      title="Previously rejected by Coordinator. Individual review & acknowledgment required; excluded from bulk endorsement."
                                    >
                                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                                    </span>
                                  ) : (
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={(e) => {
                                        const next = new Set(selectedRowIds);
                                        if (e.target.checked) next.add(row.id);
                                        else next.delete(row.id);
                                        setSelectedRowIds(next);
                                      }}
                                      className="rounded border-slate-300 text-[#540225] focus:ring-[#721c3b]/30 cursor-pointer"
                                    />
                                  )}
                                </td>
                              )}

                              {/* 1. Beneficiary Faculty */}
                              <td className="py-3.5 px-5">
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-[#0b1c30]">
                                      {row.teacher?.name || 'Faculty Member'}
                                    </span>
                                    {isDeanSelf && (
                                      <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-900 border border-purple-200 text-[10px] font-bold shadow-2xs inline-flex items-center gap-1">
                                        <GraduationCap className="w-3 h-3 text-purple-600" />
                                        <span>🎓 Dean&apos;s Own Teaching Hours (Endorsed by Dean)</span>
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-slate-500">
                                    {row.teacher?.academic_title || row.teacher?.role || 'Lecturer'} • {row.teacher?.email}
                                  </span>
                                </div>
                              </td>

                              {/* 2. Course & Stage */}
                              <td className="py-3.5 px-4">
                                {(() => {
                                  const code = (row.course?.code || row.course_code || 'GEN').trim().toUpperCase();
                                  let title = row.course?.title || '';
                                  let stage = row.course?.stage || '';
                                  const stageMatch = (row.course_activity || '').match(/\((Stage\s*\d+|Postgraduate[^)]*)\)/i);
                                  if (stageMatch) stage = stageMatch[1];
                                  if (!title && row.course_activity) {
                                    let clean = row.course_activity
                                      .replace(/\s*[•\-]\s*Cycle\s+[^\n]+/gi, '')
                                      .replace(/\s*[•\-]\s*(?:Fall|Spring|Summer)\s+Semester\s+[^\n]+/gi, '')
                                      .replace(/\s*[•\-]\s*Active\s+Cycle[^\n]*/gi, '')
                                      .trim();
                                    if (clean.includes(':')) {
                                      title = clean.split(':')[1]?.trim() || '';
                                    } else {
                                      title = clean;
                                    }
                                    title = title.replace(/\s*\([^)]*\)\s*$/, '').trim();
                                  }
                                  if (!title || title === row.notes) title = 'Instructional Course';
                                  const stageSuffix = stage ? ` (${stage})` : '';
                                  const fullDisplay = `${code}: ${title}${stageSuffix}`;

                                  return (
                                    <div className="flex flex-col gap-1 max-w-[220px]">
                                      <span className="px-2 py-0.5 rounded text-[10px] font-bold border font-mono bg-slate-100 text-slate-800 border-slate-200 w-fit">
                                        {code}
                                      </span>
                                      <p className="text-slate-800 font-semibold text-xs leading-snug truncate" title={fullDisplay}>
                                        {title}{stageSuffix}
                                      </p>
                                    </div>
                                  );
                                })()}
                              </td>

                              {/* 3. Hours Breakdown */}
                              <td className="py-3.5 px-4">
                                <div className="flex flex-col gap-1">
                                  <span className="inline-block px-2.5 py-0.5 rounded-md bg-pink-50 text-[#540225] border border-pink-200 font-headline font-extrabold text-xs w-fit">
                                    {Number(row.hours).toFixed(1)} hrs total
                                  </span>
                                  {(row.is_special_condition || row.dynamic_exceeds_cap || checkDeanRowDynamicallyExceedsCap(row, requests)) && (
                                    <span
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-300 font-bold text-[10px] shadow-2xs w-fit"
                                      title={
                                        row.special_condition_reason ||
                                        'This request exceeds the weekly instructional cap and was authorized by the HoD under a special condition exception.'
                                      }
                                    >
                                      <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                                      <span>Special Exception</span>
                                    </span>
                                  )}
                                  <span className="text-[10px] text-slate-400 font-medium">
                                    {row.session_type || 'Extra Session'}
                                  </span>
                                </div>
                              </td>

                              {/* 4. Department */}
                              <td className="py-3.5 px-4">
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-medium text-[11px]">
                                  <Building2 className="w-3 h-3 text-slate-400" />
                                  {row.department || row.teacher?.department?.name || 'Department'}
                                </span>
                              </td>

                              {/* 5. Date */}
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {(() => {
                                  const priorCycleInfo = getDeanRowPriorCycleInfo(row);
                                  return (
                                    <div className="flex flex-col">
                                      <span className="font-semibold text-slate-800">
                                        {new Date(row.date).toLocaleDateString('en-US', {
                                          month: 'short',
                                          day: '2-digit',
                                          year: 'numeric',
                                        })}
                                      </span>
                                      <div className="flex items-center gap-1.5 mt-0.5">
                                        <span className="text-[10px] text-slate-400">
                                          {new Date(row.date).toLocaleDateString('en-US', { weekday: 'short' })}
                                        </span>
                                        {priorCycleInfo.isPriorCycle && (
                                          <span
                                            className="inline-flex items-center text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 leading-none"
                                            title={`Prior-cycle teaching date (${priorCycleInfo.teachingCycleRange}); settles in ${priorCycleInfo.settlementCycleRange}.`}
                                          >
                                            Prior Cycle
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })()}
                              </td>

                              {/* 6. Status & Actions */}
                              <td className="py-3 px-6 text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-2 w-full">
                                  {isPending ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleEndorse(row.id)}
                                        disabled={actionLoadingId === row.id}
                                        className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-all shadow-2xs cursor-pointer disabled:opacity-50 shrink-0"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        <span>{actionLoadingId === row.id ? 'Endorsing...' : 'Endorse to Coordinator'}</span>
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRejectionModal({
                                            isOpen: true,
                                            row,
                                            reason: '',
                                            submitting: false,
                                          })
                                        }
                                        disabled={actionLoadingId === row.id}
                                        className="inline-flex items-center gap-1 px-2 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs border border-rose-200 transition-all cursor-pointer disabled:opacity-50 shrink-0"
                                      >
                                        <XCircle className="w-3.5 h-3.5" />
                                        <span>Reject</span>
                                      </button>
                                    </>
                                  ) : row.status === 'PENDING_COORDINATOR' ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-blue-50 text-blue-900 border border-blue-200 text-[11px] font-bold shrink-0">
                                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                                      Endorsed • Awaiting Coord.
                                    </span>
                                  ) : row.status === 'APPROVED' ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold shrink-0">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                      Approved by Coordinator
                                    </span>
                                  ) : row.status === 'PAID' ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold shrink-0">
                                      <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                                      Paid / Finalized
                                    </span>
                                  ) : row.status === 'REJECTED' ? (
                                    <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[11px] font-bold shrink-0">
                                      <XCircle className="w-3.5 h-3.5 text-rose-600" />
                                      <span>Rejected by {row.rejected_by_role === 'DEAN' ? 'Dean' : 'Coordinator'}</span>
                                    </span>
                                  ) : (
                                    <span className="px-2 h-7 rounded bg-slate-100 text-slate-700 text-xs font-semibold shrink-0 inline-flex items-center">
                                      {row.status}
                                    </span>
                                  )}

                                  {/* Compact View Details Button (pinned to far right) */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const isSpecial = checkDeanRowDynamicallyExceedsCap(row, requests);
                                      setSelectedDetailClaim({
                                        ...row,
                                        is_special_condition: Boolean(row.is_special_condition || isSpecial),
                                        dynamic_exceeds_cap: isSpecial,
                                      });
                                    }}
                                    className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200 hover:border-slate-300 transition-all shadow-2xs cursor-pointer shrink-0"
                                    title="View full claim details, hours breakdown & HoD notes"
                                    aria-label="View Details"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                {/* Warning Badge for Resubmission After Coordinator Rejection */}
                                {isResubmittedAfterCoord && (
                                  <div className="mt-1.5 flex justify-end">
                                    <button
                                      type="button"
                                      onClick={() => setExpandedWarningId(isWarningExpanded ? null : row.id)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-300 text-[10px] font-bold hover:bg-amber-100 transition-colors cursor-pointer"
                                    >
                                      <AlertTriangle className="w-3 h-3 text-amber-600" />
                                      <span>⚠️ Resubmitted After Coordinator Rejection</span>
                                      {isWarningExpanded ? (
                                        <ChevronUp className="w-3 h-3 ml-0.5" />
                                      ) : (
                                        <ChevronDown className="w-3 h-3 ml-0.5" />
                                      )}
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>

                            {/* Coordinator Rejection History Alert Box */}
                            {isResubmittedAfterCoord && isWarningExpanded && (
                              <tr className="bg-amber-50/60 border-b border-amber-200">
                                <td colSpan={showPendingColumn ? 7 : 6} className="p-3 px-6">
                                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-1">
                                    <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                                      <span>Coordinator Rejection History &amp; Resubmission Notice</span>
                                      {row.previous_coordinator_rejected_at && (
                                        <span className="text-[10px] text-amber-700 font-normal">
                                          (Rejected on {new Date(row.previous_coordinator_rejected_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-xs text-amber-800 font-medium pl-6">
                                      <strong>Coordinator Feedback:</strong> &ldquo;
                                      {row.previous_coordinator_rejection_reason || 'No specific reason text logged.'}
                                      &rdquo;
                                    </p>
                                    <p className="text-[11px] text-amber-700 pl-6 leading-tight">
                                      The Head of Department has updated the hours/justification and resubmitted this claim. Please verify the amended details before providing Stage 1 Dean endorsement.
                                    </p>

                                    {isPending && (
                                      <div className="pt-2.5 mt-2 border-t border-amber-200/80 pl-6 flex items-center justify-between flex-wrap gap-2">
                                        <p className="text-[11px] text-amber-900 font-semibold">
                                          Individual Dean review required prior to re-endorsing to Academic Coordinator.
                                        </p>
                                        <button
                                          type="button"
                                          onClick={() => handleEndorse(row.id)}
                                          disabled={actionLoadingId === row.id}
                                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white font-bold text-xs transition-all shadow-sm cursor-pointer disabled:opacity-50"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                          <span>{actionLoadingId === row.id ? 'Endorsing...' : 'Acknowledge & Endorse Resubmission'}</span>
                                        </button>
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
                </table>
              </div>
            </div>
              );
            })()}
          </div>
        </main>
      </div>

      {/* Reject Modal */}
      {rejectionModal.isOpen && rejectionModal.row && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden text-left animate-in zoom-in-95 duration-200">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-200">
                  <XCircle className="w-4 h-4" />
                </div>
                <h3 className="font-headline font-bold text-base text-[#0b1c30]">Reject Extra Hours Claim</h3>
              </div>
              <button
                onClick={() => setRejectionModal({ isOpen: false, row: null, reason: '', submitting: false })}
                className="text-slate-400 hover:text-slate-700 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Beneficiary:</span>
                  <span className="font-bold text-slate-800">{rejectionModal.row.teacher?.name || 'Faculty Member'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Course / Deliverable:</span>
                  <span className="font-semibold text-slate-800">{rejectionModal.row.course_code} • {rejectionModal.row.hours} hrs</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Rejection Reason / Guidance Feedback <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={4}
                  value={rejectionModal.reason}
                  onChange={(e) => setRejectionModal((prev) => ({ ...prev, reason: e.target.value }))}
                  placeholder="Specify why this claim cannot be endorsed (e.g. syllabus mismatch, schedule conflict, or request reduction of hours)..."
                  className="w-full p-3 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  This note will be transmitted directly to the Head of Department in their Submissions Outbox.
                </p>
              </div>
            </div>

            <div className="p-4 px-5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectionModal({ isOpen: false, row: null, reason: '', submitting: false })}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/80 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRejectSubmit}
                disabled={rejectionModal.submitting || !rejectionModal.reason.trim()}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
              >
                {rejectionModal.submitting ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Request Details Modal */}
      <RequestDetailsModal
        isOpen={Boolean(selectedDetailClaim)}
        claim={selectedDetailClaim}
        onClose={() => setSelectedDetailClaim(null)}
        mode="dean"
        existingRequests={requests}
        onEndorse={canReviewDeanRequests ? handleEndorse : undefined}
        onReject={
          canReviewDeanRequests
            ? (claim) => {
                setRejectionModal({
                  isOpen: true,
                  row: claim as DeanTimesheetRow,
                  reason: '',
                  submitting: false,
                });
              }
            : undefined
        }
        isActingLoading={Boolean(actionLoadingId)}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed bottom-6 right-6 z-50 max-w-md p-4 rounded-2xl shadow-2xl flex items-start gap-3 border text-white animate-in slide-in-from-bottom-5 duration-300 ${
            toastMessage.type === 'error'
              ? 'bg-rose-950 border-rose-800'
              : toastMessage.type === 'info'
              ? 'bg-slate-900 border-slate-800'
              : 'bg-emerald-950 border-emerald-800'
          }`}
        >
          {toastMessage.type === 'error' ? (
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          ) : toastMessage.type === 'info' ? (
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 text-xs">
            <h5 className="font-bold text-white">{toastMessage.title}</h5>
            <p className="text-slate-300 mt-0.5 leading-relaxed">{toastMessage.desc}</p>
          </div>
          <button
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-white cursor-pointer ml-2"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

