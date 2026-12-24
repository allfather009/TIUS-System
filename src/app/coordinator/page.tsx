'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import {
  CheckCircle2,
  XCircle,
  Search,
  AlertCircle,
  RefreshCw,
  CheckCheck,
  AlertTriangle,
  FileText,
  ChevronLeft,
  ChevronRight,
  Coins,
  Lock,
  Eye,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useSession } from '@/lib/context/SessionContext';
import { Department, Faculty, SystemSettings, PayrollSettings } from '@/types/database';
import { getHierarchyData } from '@/lib/services/hierarchyService';
import {
  getSystemSettings,
  updateSystemSettings,
} from '@/lib/services/systemSettingsService';
import {
  getPayrollSettings,
  updatePayrollSettings,
} from '@/lib/services/payrollSettingsService';
import { CurrencySettingsModal } from '@/components/payroll/CurrencySettingsModal';
import { CycleSettingsModal } from '@/components/payroll/CycleSettingsModal';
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

interface CoordinatorRequest {
  id: string;
  teacher_id: string;
  submitted_by_id: string;
  hod_id?: string | null;
  date: string;
  payroll_cycle?: string | null;
  hours: number;
  status:
    | 'PENDING'
    | 'PENDING_DEAN'
    | 'PENDING_COORDINATOR'
    | 'PENDING_HOD_APPROVAL'
    | 'APPROVED'
    | 'REJECTED'
    | 'REJECTED_BY_DEAN'
    | 'PAID'
    | 'EXPIRED';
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
  dean_endorsement_note?: string | null;
  dean_approver?: {
    id: string;
    name: string;
    email: string;
    role?: string;
    roles?: string[];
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
    roles?: string[];
    managed_faculty_id?: string | null;
    academic_title?: string | null;
    max_weekly_hours?: number | null;
    department?: {
      id: string;
      name: string;
      code?: string;
      faculty_id?: string | null;
    } | null;
  } | null;
  submitted_by?: {
    id: string;
    name: string;
    email: string;
    role?: string;
    roles?: string[];
    managed_faculty_id?: string | null;
    academic_title?: string | null;
  } | null;
}

const COORDINATOR_PENDING_STATUSES = new Set(['PENDING', 'PENDING_COORDINATOR']);
const COORDINATOR_APPROVED_STATUSES = new Set(['APPROVED', 'PAID']);
const COORDINATOR_REJECTED_STATUSES = new Set(['REJECTED', 'REJECTED_BY_DEAN']);

function isCoordinatorQueueStatus(status?: string | null): boolean {
  const s = String(status || '').toUpperCase();
  return (
    COORDINATOR_PENDING_STATUSES.has(s) ||
    COORDINATOR_APPROVED_STATUSES.has(s) ||
    COORDINATOR_REJECTED_STATUSES.has(s)
  );
}

function checkCoordinatorRowDynamicallyExceedsCap(
  req: CoordinatorRequest,
  allReqs: CoordinatorRequest[]
): boolean {
  if (req.is_special_condition || req.dynamic_exceeds_cap) return true;
  if (!COORDINATOR_PENDING_STATUSES.has(req.status)) return false;

  const teacherId = req.teacher_id || req.teacher?.id;
  if (!teacherId || !req.date) return false;

  const teacherCap =
    req.teacher?.max_weekly_hours != null ? Number(req.teacher.max_weekly_hours) : 8.0;
  const weekBounds = getUniversityWeekBounds(req.date);

  const priorApproved = allReqs
    .filter((other) => {
      if (other.id === req.id) return false;
      const otherTeacherId = other.teacher_id || other.teacher?.id;
      if (otherTeacherId !== teacherId) return false;
      if (!COORDINATOR_APPROVED_STATUSES.has(other.status)) return false;
      const otherDate = typeof other.date === 'string' ? other.date.split('T')[0] : '';
      return otherDate >= weekBounds.startDate && otherDate <= weekBounds.endDate;
    })
    .reduce((sum, other) => sum + Number(other.hours || 0), 0);

  return priorApproved + Number(req.hours || 0) > teacherCap;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatCoordinatorCourseDisplay(req: CoordinatorRequest): {
  courseCode: string;
  courseTitle: string;
  deliverable: string;
} {
  const courseCode = (req.course?.code || req.course_code || 'GEN').trim().toUpperCase();

  let title = '';

  // 1. Official course title takes highest precedence
  if (req.course?.title) {
    title = req.course.title;
  }

  // 2. Fallback to course_activity (never req.notes)
  if (!title && req.course_activity) {
    title = req.course_activity
      .replace(/\s*[•\-]\s*Cycle\s+[^\n]+/gi, '')
      .replace(/\s*[•\-]\s*(?:Fall|Spring|Summer)\s+Semester\s+[^\n]+/gi, '')
      .replace(/\s*[•\-]\s*Active\s+Cycle[^\n]*/gi, '')
      .trim();
  }

  // Strip any redundant leading "CODE:" or "CODE -" prefix (while preserving internal colons like "Engineering Mechanics: Statics")
  if (title) {
    if (courseCode && courseCode !== 'GEN') {
      const exactCodePrefix = new RegExp(`^${escapeRegExp(courseCode)}\\s*[:\\-–—]\\s*`, 'i');
      title = title.replace(exactCodePrefix, '').trim();
    }
    title = title.replace(/^[A-Z]{2,6}\d{2,4}[A-Z]?\s*[:\-–—]\s*/i, '').trim();
    // Strip any trailing stage string like (Stage 3) or (Postgraduate)
    title = title.replace(/\s*\((Stage\s*\d+|Postgraduate[^)]*)\)\s*$/i, '').trim();
  }

  // Guard against residual notes overwrite or empty text
  if (!title || (req.notes && title === req.notes) || title.length < 2) {
    title = 'Instructional Course';
  }

  return {
    courseCode,
    courseTitle: title,
    deliverable: req.session_type || 'Instructional Deliverable',
  };
}

/**
 * Restricts the neutral slate `Prior Cycle` indicator strictly to genuine carryover claims:
 * - Active/pending claims whose teaching date falls before the current active cycle's start date, OR
 * - Approved/paid claims whose teaching date belongs to an earlier cycle than their explicitly assigned payrollCycle.
 * - Never flags historical rejected claims from closed cycles.
 */
function getCoordinatorRowPriorCycleInfo(
  req: CoordinatorRequest,
  activeCycleKey: string | null
) {
  const empty = {
    isPriorCycle: false,
    shortDateLabel: '',
    teachingCycleRange: '',
    settlementCycleRange: '',
    auditLabel: '',
  };
  if (!req.date) return empty;

  const status = String(req.status || '').toUpperCase();

  // Never show Prior Cycle on rejected rows
  if (COORDINATOR_REJECTED_STATUSES.has(status)) {
    return empty;
  }

  if (COORDINATOR_PENDING_STATUSES.has(status)) {
    const byActive = getPriorCycleClassInfo(req.date, activeCycleKey);
    if (byActive.isPriorCycle) return byActive;
    if (req.payroll_cycle && parsePayrollCycleKey(req.payroll_cycle)) {
      const byStamped = getPriorCycleClassInfo(req.date, req.payroll_cycle);
      return byStamped.isPriorCycle ? byStamped : empty;
    }
    return empty;
  }

  if (COORDINATOR_APPROVED_STATUSES.has(status)) {
    if (req.payroll_cycle && parsePayrollCycleKey(req.payroll_cycle)) {
      const byStamped = getPriorCycleClassInfo(req.date, req.payroll_cycle);
      return byStamped.isPriorCycle ? byStamped : empty;
    }
    return empty;
  }

  return empty;
}

export default function CoordinatorPortalPage() {
  const session = useSession();

  // Data states
  const [requests, setRequests] = useState<CoordinatorRequest[]>([]);
  const [faculties, setFaculties] = useState<Faculty[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);

  // Active billing cycle baseline
  const defaultTIUCycle = useMemo(() => getActiveTIUPayrollCycle(), []);
  const defaultActiveCycleKey = useMemo(
    () => formatPayrollCycleKey(defaultTIUCycle.startDate, defaultTIUCycle.endDate),
    [defaultTIUCycle]
  );

  // Filters & Search
  const [activeTab, setActiveTab] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'>('PENDING');
  const [selectedCycleId, setSelectedCycleId] = useState<string>(defaultActiveCycleKey);
  const [selectedFacultyId, setSelectedFacultyId] = useState<string>('ALL');
  const [selectedDeptId, setSelectedDeptId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // Batch Selection
  const [selectedRequestIds, setSelectedRequestIds] = useState<Set<string>>(new Set());

  // Rejection Modal State (supports both single and bulk rejection)
  const [rejectionModal, setRejectionModal] = useState<{
    isOpen: boolean;
    requests: CoordinatorRequest[];
    reason: string;
    submitting: boolean;
  }>({
    isOpen: false,
    requests: [],
    reason: '',
    submitting: false,
  });

  // Claim Details Modal State
  const [selectedDetailClaim, setSelectedDetailClaim] = useState<CoordinatorRequest | null>(null);

  // Rejection Reason View Modal State
  const [viewRejectionReasonRequest, setViewRejectionReasonRequest] =
    useState<CoordinatorRequest | null>(null);

  // Settings & Currency
  const [systemSettings, setSystemSettings] = useState<SystemSettings | null>(null);
  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings | null>(null);
  const [isCurrencyModalOpen, setIsCurrencyModalOpen] = useState(false);
  const [isCycleModalOpen, setIsCycleModalOpen] = useState(false);

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<{
    type: 'success' | 'error' | 'info';
    title: string;
    desc: string;
  } | null>(null);

  const showToast = useCallback(
    (title: string, desc: string, type: 'success' | 'error' | 'info' = 'success') => {
      setToastMessage({ type, title, desc });
      setTimeout(() => {
        setToastMessage((prev) => (prev?.title === title && prev?.desc === desc ? null : prev));
      }, 4500);
    },
    []
  );

  // Active Cycle Key & Label (prefers configured payrollSettings, falls back to TIU calendar cycle)
  const activeCycleInfo = useMemo(() => {
    if (payrollSettings?.start_date && payrollSettings?.end_date) {
      const key = formatPayrollCycleKey(payrollSettings.start_date, payrollSettings.end_date);
      const parsed = parsePayrollCycleKey(key);
      if (key && parsed) {
        return { key, rangeLabel: parsed.rangeLabel };
      }
    }
    return {
      key: defaultActiveCycleKey,
      rangeLabel: defaultTIUCycle.rangeLabel,
    };
  }, [payrollSettings, defaultActiveCycleKey, defaultTIUCycle.rangeLabel]);

  // Keep default cycle aligned if configured payroll cycle differs from initial fallback
  const hasUserChangedCycleRef = useRef(false);
  useEffect(() => {
    if (!hasUserChangedCycleRef.current && activeCycleInfo.key && selectedCycleId !== activeCycleInfo.key) {
      setSelectedCycleId(activeCycleInfo.key);
    }
  }, [activeCycleInfo.key, selectedCycleId]);

  // Fetch Requests & Auxiliary Data
  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [resRequests, hierarchy, sysSettings, paySettings] = await Promise.all([
          fetch('/api/requests', { cache: 'no-store' }).then((r) => r.json()),
          getHierarchyData(),
          getSystemSettings(),
          getPayrollSettings(),
        ]);

        if (resRequests.success && Array.isArray(resRequests.data)) {
          setRequests(resRequests.data);
        }
        setFaculties(
          (hierarchy.faculties || [])
            .slice()
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
        );
        setDepartments(
          (hierarchy.departments || [])
            .slice()
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
        );
        setSystemSettings(sysSettings);
        setPayrollSettings(paySettings);
      } catch (err) {
        console.error('[Coordinator] Failed to load requests:', err);
        if (!silent) {
          showToast('Data Error', 'Unable to fetch requests from institutional database.', 'error');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [showToast]
  );

  const realtimeDebounceRef = useRef<NodeJS.Timeout | null>(null);

  // Silent Background Real-Time Subscription (Headless sync with 300ms debounce)
  useEffect(() => {
    loadData();

    const supabase = createClient();
    const channel = supabase
      .channel('coordinator-realtime-silent')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'timesheets' },
        () => {
          if (realtimeDebounceRef.current) clearTimeout(realtimeDebounceRef.current);
          realtimeDebounceRef.current = setTimeout(() => {
            loadData(true);
          }, 300);
        }
      )
      .subscribe();

    return () => {
      if (realtimeDebounceRef.current) clearTimeout(realtimeDebounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [loadData]);

  // Fast department/faculty lookup maps
  const departmentMaps = useMemo(() => {
    const byId = new Map<string, Department>();
    const byLowerName = new Map<string, Department>();
    for (const d of departments) {
      byId.set(d.id, d);
      byLowerName.set(d.name.trim().toLowerCase(), d);
    }
    return { byId, byLowerName };
  }, [departments]);

  const facultyById = useMemo(() => {
    const map = new Map<string, Faculty>();
    for (const f of faculties) {
      map.set(f.id, f);
    }
    return map;
  }, [faculties]);

  // Departments scoped to selected Faculty
  const scopedDepartments = useMemo(() => {
    if (selectedFacultyId === 'ALL') return departments;
    const activeFacultyNameLower = (facultyById.get(selectedFacultyId)?.name || '').trim().toLowerCase();
    return departments.filter((d) => {
      if (d.faculty_id && d.faculty_id === selectedFacultyId) return true;
      if (activeFacultyNameLower && d.faculty && d.faculty.trim().toLowerCase() === activeFacultyNameLower) {
        return true;
      }
      return false;
    });
  }, [departments, selectedFacultyId, facultyById]);

  const facultyFilterOptions: CustomSelectOption[] = useMemo(
    () => [
      { value: 'ALL', label: `All Faculties (${faculties.length})` },
      ...faculties.map((f) => ({
        value: f.id,
        label: f.name,
      })),
    ],
    [faculties]
  );

  const departmentFilterOptions: CustomSelectOption[] = useMemo(
    () => [
      { value: 'ALL', label: `All Departments (${scopedDepartments.length})` },
      ...scopedDepartments.map((d) => ({
        value: d.id,
        label: d.name,
      })),
    ],
    [scopedDepartments]
  );

  // Cycle selector options: Active Cycle (default), All Cycles, then available historical cycles newest-first
  const cycleFilterOptions: CustomSelectOption[] = useMemo(() => {
    const historicalKeys = new Set<string>();
    for (const r of requests) {
      if (!isCoordinatorQueueStatus(r.status)) continue;
      const key = resolveEffectivePayrollCycleKey(r);
      if (key && key !== activeCycleInfo.key && parsePayrollCycleKey(key)) {
        historicalKeys.add(key);
      }
    }

    const sortedHistorical = Array.from(historicalKeys).sort((a, b) => b.localeCompare(a));

    return [
      { value: activeCycleInfo.key, label: `Active Cycle: ${activeCycleInfo.rangeLabel}` },
      ...sortedHistorical.map((key) => {
        const parsed = parsePayrollCycleKey(key);
        return {
          value: key,
          label: parsed ? parsed.rangeLabel : key,
        };
      }),
      { value: 'ALL', label: 'All Cycles' },
    ];
  }, [requests, activeCycleInfo.key, activeCycleInfo.rangeLabel]);

  // Resolve a request's Department & Faculty cleanly
  const resolveRequestDepartment = useCallback(
    (req: CoordinatorRequest): Department | null => {
      if (req.department_id && departmentMaps.byId.has(req.department_id)) {
        return departmentMaps.byId.get(req.department_id)!;
      }
      if (req.teacher?.department?.id && departmentMaps.byId.has(req.teacher.department.id)) {
        return departmentMaps.byId.get(req.teacher.department.id)!;
      }
      const deptName = (req.department || req.teacher?.department?.name || '').trim().toLowerCase();
      if (deptName && departmentMaps.byLowerName.has(deptName)) {
        return departmentMaps.byLowerName.get(deptName)!;
      }
      return null;
    },
    [departmentMaps]
  );

  // Base Scope: Strictly excludes EXPIRED, PENDING_DEAN (pre-Stage-2), and unrecognized ghost rows,
  // and applies Cycle + Faculty + Department filters so tab counts reconcile 1-to-1.
  const scopedRequests = useMemo(() => {
    const selectedFacultyNameLower =
      selectedFacultyId !== 'ALL'
        ? (facultyById.get(selectedFacultyId)?.name || '').trim().toLowerCase()
        : '';
    const selectedDeptNameLower =
      selectedDeptId !== 'ALL'
        ? (departmentMaps.byId.get(selectedDeptId)?.name || '').trim().toLowerCase()
        : '';

    return requests.filter((req) => {
      // Exclude ghost / expired / pre-Stage-2 statuses so Pending + Approved + Rejected === All Requests
      if (!isCoordinatorQueueStatus(req.status)) return false;

      // 1. Cycle filter
      if (selectedCycleId !== 'ALL') {
        const isPending = COORDINATOR_PENDING_STATUSES.has(req.status);
        if (selectedCycleId === activeCycleInfo.key) {
          // Currently pending Coordinator claims always remain visible under Active Cycle
          if (!isPending && resolveEffectivePayrollCycleKey(req) !== activeCycleInfo.key) {
            return false;
          }
        } else {
          // Historical cycle: exclude in-flight pending claims and match exact cycle key
          if (isPending) return false;
          if (resolveEffectivePayrollCycleKey(req) !== selectedCycleId) return false;
        }
      }

      // 2. Faculty filter
      if (selectedFacultyId !== 'ALL') {
        const dept = resolveRequestDepartment(req);
        const reqFacultyId = dept?.faculty_id || req.teacher?.department?.faculty_id || null;
        const matchesFacultyId = reqFacultyId === selectedFacultyId;
        const matchesFacultyName = Boolean(
          selectedFacultyNameLower &&
            dept?.faculty &&
            dept.faculty.trim().toLowerCase() === selectedFacultyNameLower
        );
        if (!matchesFacultyId && !matchesFacultyName) return false;
      }

      // 3. Department filter
      if (selectedDeptId !== 'ALL') {
        const dept = resolveRequestDepartment(req);
        const rowDeptId = dept?.id || req.department_id || req.teacher?.department?.id || '';
        const rowDeptName = (req.department || req.teacher?.department?.name || '').trim().toLowerCase();
        const matchesDeptId = rowDeptId === selectedDeptId;
        const matchesDeptName = Boolean(selectedDeptNameLower && rowDeptName === selectedDeptNameLower);
        if (!matchesDeptId && !matchesDeptName) return false;
      }

      return true;
    });
  }, [
    requests,
    selectedCycleId,
    activeCycleInfo.key,
    selectedFacultyId,
    facultyById,
    selectedDeptId,
    departmentMaps,
    resolveRequestDepartment,
  ]);

  // Reconciled Dynamic Tab Counts (Pending + Approved + Rejected === All Requests ALWAYS)
  const counts = useMemo(() => {
    const pending = scopedRequests.filter((r) => COORDINATOR_PENDING_STATUSES.has(r.status)).length;
    const approved = scopedRequests.filter((r) => COORDINATOR_APPROVED_STATUSES.has(r.status)).length;
    const rejected = scopedRequests.filter((r) => COORDINATOR_REJECTED_STATUSES.has(r.status)).length;
    return {
      pending,
      approved,
      rejected,
      all: pending + approved + rejected,
    };
  }, [scopedRequests]);

  // Filtered Requests (Tab + Search applied on top of Cycle + Faculty + Department scope)
  const filteredRequests = useMemo(() => {
    return scopedRequests.filter((req) => {
      if (activeTab === 'PENDING' && !COORDINATOR_PENDING_STATUSES.has(req.status)) return false;
      if (activeTab === 'APPROVED' && !COORDINATOR_APPROVED_STATUSES.has(req.status)) return false;
      if (activeTab === 'REJECTED' && !COORDINATOR_REJECTED_STATUSES.has(req.status)) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const teacherName = req.teacher?.name?.toLowerCase() || '';
        const submitterName = req.submitted_by?.name?.toLowerCase() || '';
        const course = `${req.course?.code || req.course_code || ''} ${req.course?.title || ''}`.toLowerCase();
        const deliverable = (req.notes || req.course_activity || '').toLowerCase();
        const dept = (req.department || req.teacher?.department?.name || '').toLowerCase();

        return (
          teacherName.includes(q) ||
          submitterName.includes(q) ||
          course.includes(q) ||
          deliverable.includes(q) ||
          dept.includes(q)
        );
      }

      return true;
    });
  }, [scopedRequests, activeTab, searchQuery]);

  // Smart Default & Column Sorting (FIFO oldest-first on Pending Review, newest-first on other tabs)
  const coordinatorSortComparators = useMemo(
    () => ({
      faculty: {
        accessor: (r: CoordinatorRequest) => r.teacher?.name || '',
        type: 'string' as const,
      },
      department: {
        accessor: (r: CoordinatorRequest) => r.department || r.teacher?.department?.name || '',
        type: 'string' as const,
      },
      course: {
        accessor: (r: CoordinatorRequest) => r.course?.code || r.course_code || '',
        type: 'string' as const,
      },
      hours: {
        accessor: (r: CoordinatorRequest) => Number(r.hours),
        type: 'number' as const,
      },
      date: {
        accessor: (r: CoordinatorRequest) => r.date,
        tieBreaker: (r: CoordinatorRequest) => r.created_at,
        type: 'date' as const,
      },
    }),
    []
  );

  const coordinatorDefaultSort = useMemo(
    () => ({
      key: 'date' as const,
      direction: (activeTab === 'PENDING' ? 'asc' : 'desc') as 'asc' | 'desc',
    }),
    [activeTab]
  );

  const handleSortPageReset = useCallback(() => {
    setCurrentPage(1);
  }, []);

  const {
    sortedData: sortedRequests,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: filteredRequests,
    defaultSort: coordinatorDefaultSort,
    comparators: coordinatorSortComparators,
    onSortChange: handleSortPageReset,
  });

  // Pagination (runs AFTER filtering and sorting)
  const totalPages = Math.ceil(sortedRequests.length / pageSize) || 1;
  const paginatedRequests = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedRequests.slice(start, start + pageSize);
  }, [sortedRequests, currentPage, pageSize]);

  // Check whether a specific request is locked by Finance cycle lockout
  const isRequestCycleLocked = useCallback(
    (req: CoordinatorRequest): boolean => {
      if (session.role === 'SUPER_ADMIN') return false;
      if (!payrollSettings?.is_locked || !payrollSettings.start_date || !payrollSettings.end_date) {
        return false;
      }
      return req.date >= payrollSettings.start_date && req.date <= payrollSettings.end_date;
    },
    [session.role, payrollSettings]
  );

  // Selectable pending rows across current filtered view and current page
  const selectablePendingIdsInView = useMemo(() => {
    return new Set(
      filteredRequests
        .filter((r) => COORDINATOR_PENDING_STATUSES.has(r.status) && !isRequestCycleLocked(r))
        .map((r) => r.id)
    );
  }, [filteredRequests, isRequestCycleLocked]);

  const selectablePendingPaginatedIds = useMemo(() => {
    return paginatedRequests
      .filter((r) => COORDINATOR_PENDING_STATUSES.has(r.status) && !isRequestCycleLocked(r))
      .map((r) => r.id);
  }, [paginatedRequests, isRequestCycleLocked]);

  // Prune stale selections whenever filters/tab/cycle change so bulk bar never shows for hidden rows
  useEffect(() => {
    setSelectedRequestIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (selectablePendingIdsInView.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [selectablePendingIdsInView]);

  const allPendingSelectedOnPage =
    selectablePendingPaginatedIds.length > 0 &&
    selectablePendingPaginatedIds.every((id) => selectedRequestIds.has(id));

  const toggleSelectAllPendingOnPage = () => {
    setSelectedRequestIds((prev) => {
      const next = new Set(prev);
      if (allPendingSelectedOnPage) {
        selectablePendingPaginatedIds.forEach((id) => next.delete(id));
      } else {
        selectablePendingPaginatedIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const toggleSelectRow = (id: string) => {
    setSelectedRequestIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Handle Approve (Single or Batch)
  const handleApprove = async (ids: string[]) => {
    if (ids.length === 0) return;

    if (
      session.role !== 'SUPER_ADMIN' &&
      payrollSettings?.is_locked &&
      payrollSettings.start_date &&
      payrollSettings.end_date
    ) {
      const lockedItem = requests.find(
        (r) =>
          ids.includes(r.id) &&
          r.date >= payrollSettings.start_date &&
          r.date <= payrollSettings.end_date
      );
      if (lockedItem) {
        showToast(
          'Action Blocked',
          `The payroll cycle (${payrollSettings.cycle_name || 'Active Cycle'}) is currently locked by Finance. Approvals are frozen.`,
          'error'
        );
        return;
      }
    }

    const isBatch = ids.length > 1;
    if (isBatch) setBatchLoading(true);
    else setActionLoadingId(ids[0]);

    try {
      const res = await fetch('/api/requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids,
          status: 'APPROVED',
          reviewer_id: session.user?.id,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to approve request(s).');
      }

      const nowIso = new Date().toISOString();
      setRequests((prev) =>
        prev.map((r) =>
          ids.includes(r.id)
            ? {
                ...r,
                status: 'APPROVED',
                approved_at: nowIso,
                payroll_cycle: activeCycleInfo.key,
              }
            : r
        )
      );

      setSelectedRequestIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });

      showToast(
        isBatch ? 'Batch Approval Successful' : 'Request Approved',
        isBatch
          ? `Successfully approved ${ids.length} pending extra hours requests.`
          : 'Request status updated to APPROVED and recorded in institutional audit log.',
        'success'
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Coordinator] Approve error:', msg);
      showToast('Approval Failed', msg, 'error');
    } finally {
      if (isBatch) setBatchLoading(false);
      else setActionLoadingId(null);
    }
  };

  // Open Rejection Modal (Single or Bulk)
  const openRejectionModal = (targetRequests: CoordinatorRequest[]) => {
    if (targetRequests.length === 0) return;

    if (targetRequests.some((req) => isRequestCycleLocked(req))) {
      showToast(
        'Action Blocked',
        `The payroll cycle (${payrollSettings?.cycle_name || 'Active Cycle'}) is currently locked by Finance. Actions are frozen.`,
        'error'
      );
      return;
    }

    setRejectionModal({
      isOpen: true,
      requests: targetRequests,
      reason: '',
      submitting: false,
    });
  };

  // Confirm Rejection (Single or Bulk)
  const handleConfirmRejection = async () => {
    if (rejectionModal.requests.length === 0) return;
    const targetIds = rejectionModal.requests.map((r) => r.id);
    const isBatch = targetIds.length > 1;

    setRejectionModal((prev) => ({ ...prev, submitting: true }));

    try {
      const res = await fetch('/api/requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: targetIds,
          status: 'REJECTED',
          reason: rejectionModal.reason.trim() || undefined,
          reviewer_id: session.user?.id,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to reject request(s).');
      }

      const reasonTrimmed = rejectionModal.reason.trim();
      setRequests((prev) =>
        prev.map((r) =>
          targetIds.includes(r.id)
            ? {
                ...r,
                status: 'REJECTED',
                rejected_by_role: 'COORDINATOR',
                rejection_reason: reasonTrimmed || null,
              }
            : r
        )
      );

      setSelectedRequestIds((prev) => {
        const next = new Set(prev);
        targetIds.forEach((id) => next.delete(id));
        return next;
      });

      const singleTeacherName = rejectionModal.requests[0]?.teacher?.name || 'Faculty Member';
      setRejectionModal({ isOpen: false, requests: [], reason: '', submitting: false });

      showToast(
        isBatch ? 'Batch Rejection Completed' : 'Request Rejected',
        isBatch
          ? `Marked ${targetIds.length} extra hours claims as REJECTED.`
          : `Extra hours claim for ${singleTeacherName} marked as REJECTED with note logged.`,
        'info'
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Coordinator] Reject error:', msg);
      showToast('Rejection Failed', msg, 'error');
      setRejectionModal((prev) => ({ ...prev, submitting: false }));
    }
  };

  // Helper: Detect if HoD submitted request for themselves
  const isHodSelfRequest = (req: CoordinatorRequest) => {
    const isSameId = Boolean(
      req.submitted_by_id && req.teacher_id && req.submitted_by_id === req.teacher_id
    );
    const isHodRole =
      req.teacher?.role === 'HOD' ||
      (Array.isArray(req.teacher?.roles) && req.teacher.roles.includes('HOD'));
    return isSameId || (isHodRole && req.submitted_by_id === req.teacher_id);
  };

  // Helper: Extract Clean Rejection Note
  const extractRejectionNote = (notes?: string | null, rejectionReason?: string | null) => {
    if (rejectionReason && rejectionReason.trim().length > 0) return rejectionReason.trim();
    if (!notes) return null;
    const match = notes.match(/\[Rejected by (?:Coordinator|Dean):\s*([^\]]+)\]/i);
    return match ? match[1].trim() : null;
  };

  const userPerms = (session.user?.custom_permissions || {}) as Record<string, boolean>;
  const canViewCurrency = session.hasPermission?.('can_view_currency_settings') ?? false;
  const canEditCurrency = session.hasPermission?.('can_manage_currency') ?? false;
  const canManageCycles = session.hasPermission?.('can_lock_cycles') ?? false;

  const handleSaveCycleSettings = async (updated: Partial<PayrollSettings>) => {
    const res = await updatePayrollSettings(updated);
    if (res.data) {
      setPayrollSettings(res.data);
    }
    showToast(
      'Cycle Settings Saved',
      `Active payroll cycle updated: ${res.data?.cycle_name || 'Active Cycle'}${
        updated.is_locked ? ' • SYSTEM LOCKED' : ''
      }`
    );
  };

  const hasActiveNarrowingFilter = Boolean(
    searchQuery.trim() || selectedFacultyId !== 'ALL' || selectedDeptId !== 'ALL'
  );
  const showCheckboxColumn = selectablePendingPaginatedIds.length > 0;
  const tableColSpan = showCheckboxColumn ? 7 : 6;
  const selectedPendingRequests = useMemo(
    () =>
      filteredRequests.filter(
        (r) => selectedRequestIds.has(r.id) && selectablePendingIdsInView.has(r.id)
      ),
    [filteredRequests, selectedRequestIds, selectablePendingIdsInView]
  );

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      {/* Navigation Sidebar */}
      <Sidebar
        activeItem="coordinator"
        activeRole="COORDINATOR"
        onOpenCurrencySettings={canViewCurrency ? () => setIsCurrencyModalOpen(true) : undefined}
        onOpenCycleSettings={canManageCycles ? () => setIsCycleModalOpen(true) : undefined}
      />

      {/* Main Container Offset by Sidebar */}
      <div className="portal-content-offset">
        {/* Top Header */}
        <Header
          breadcrumbCategory="TIU Academic Affairs"
          breadcrumbPage="Coordinator Queue"
          activeViewLabel="Academic Coordinator"
          customPermissions={userPerms}
        />

        {/* Page Content */}
        <main
          className={`w-full ${session.isSimulating ? 'pt-32' : 'pt-24 sm:pt-28'} pb-16 px-3 sm:px-6 lg:px-8`}
        >
          <div className="max-w-7xl mx-auto space-y-5 pt-2">
            {/* Page Header */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1">
                <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
                  Academic Coordinator Approval Hub
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 max-w-3xl">
                  Central institutional review queue for Dean-endorsed extra hours claims across all university faculties.
                </p>
              </div>

              {canViewCurrency && systemSettings && (
                <div className="flex items-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setIsCurrencyModalOpen(true)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold border border-slate-200 transition-all shadow-2xs cursor-pointer group"
                  >
                    <Coins className="w-4 h-4 text-emerald-600 transition-transform group-hover:scale-110" />
                    <span>Rate: {(systemSettings.exchange_rate / 100).toLocaleString()} IQD</span>
                  </button>
                </div>
              )}
            </div>

            {/* Unified Filter Toolbar: Status Tabs + Cycle, Faculty, Department & Search */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
              {/* Row 1: Search + Faculty + Scoped Department + Cycle Selector */}
              <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                {/* Search Input */}
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search faculty, HoD, course..."
                    className="w-full h-9 pl-8 pr-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#800020]/20 focus:border-[#800020] focus:bg-white transition-all"
                  />
                </div>

                {/* Faculty Filter Dropdown */}
                <div className="w-full sm:w-52 shrink-0">
                  <label className="sr-only">Filter by Faculty</label>
                  <CustomSelect
                    value={selectedFacultyId}
                    onChange={(val) => {
                      setSelectedFacultyId(val);
                      setSelectedDeptId('ALL');
                      setCurrentPage(1);
                    }}
                    options={facultyFilterOptions}
                    placeholder="All Faculties"
                    searchable={faculties.length > 6}
                    triggerClassName="h-9 bg-slate-50 border-slate-200 font-semibold text-xs text-slate-800"
                  />
                </div>

                {/* Scoped Department Filter Dropdown */}
                <div className="w-full sm:w-52 shrink-0">
                  <label className="sr-only">Filter by Department</label>
                  <CustomSelect
                    value={selectedDeptId}
                    onChange={(val) => {
                      setSelectedDeptId(val);
                      setCurrentPage(1);
                    }}
                    options={departmentFilterOptions}
                    placeholder="All Departments"
                    searchable={scopedDepartments.length > 6}
                    triggerClassName="h-9 bg-slate-50 border-slate-200 font-semibold text-xs text-slate-800"
                  />
                </div>

                {/* Billing Cycle Dropdown */}
                <div className="w-full sm:w-64 shrink-0">
                  <label className="sr-only">Filter by Billing Cycle</label>
                  <CustomSelect
                    value={selectedCycleId}
                    onChange={(val) => {
                      hasUserChangedCycleRef.current = true;
                      setSelectedCycleId(val);
                      setCurrentPage(1);
                    }}
                    options={cycleFilterOptions}
                    placeholder="Select Cycle..."
                    searchable={false}
                    triggerClassName="h-9 bg-slate-50 border-slate-200 font-semibold text-xs text-slate-800"
                  />
                </div>
              </div>

              {/* Row 2: Reconciled Status Tabs (TIU Burgundy #800020 Active Pill Style) */}
              <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 text-xs font-semibold flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('PENDING');
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                    activeTab === 'PENDING'
                      ? 'bg-[#800020] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>Pending Review</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono leading-none tabular-nums ${
                      activeTab === 'PENDING'
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {counts.pending}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('APPROVED');
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                    activeTab === 'APPROVED'
                      ? 'bg-[#800020] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>Approved</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono leading-none tabular-nums ${
                      activeTab === 'APPROVED'
                        ? 'bg-white/20 text-white'
                        : 'bg-emerald-100 text-emerald-900'
                    }`}
                  >
                    {counts.approved}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('REJECTED');
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                    activeTab === 'REJECTED'
                      ? 'bg-[#800020] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>Rejected</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono leading-none tabular-nums ${
                      activeTab === 'REJECTED'
                        ? 'bg-white/20 text-white'
                        : 'bg-rose-100 text-rose-900'
                    }`}
                  >
                    {counts.rejected}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('ALL');
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                    activeTab === 'ALL'
                      ? 'bg-[#800020] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>All Requests</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono leading-none tabular-nums ${
                      activeTab === 'ALL'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {counts.all}
                  </span>
                </button>
              </div>
            </div>

            {/* Batch Action Bar (Visible ONLY when selectable pending rows are selected) */}
            {selectedPendingRequests.length > 0 && (
              <div className="p-3.5 px-5 rounded-2xl bg-[#0b1c30] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl border border-slate-700">
                <div className="flex items-center gap-3 text-xs">
                  <span className="w-6 h-6 rounded-full bg-emerald-500 text-slate-950 font-extrabold flex items-center justify-center text-xs tabular-nums">
                    {selectedPendingRequests.length}
                  </span>
                  <span className="font-medium text-slate-200">
                    pending request{selectedPendingRequests.length === 1 ? '' : 's'} selected for bulk action
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSelectedRequestIds(new Set())}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Deselect All
                  </button>
                  <button
                    type="button"
                    onClick={() => openRejectionModal(selectedPendingRequests)}
                    disabled={batchLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all shadow-md cursor-pointer disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Batch Reject ({selectedPendingRequests.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApprove(selectedPendingRequests.map((r) => r.id))}
                    disabled={batchLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCheck className={`w-3.5 h-3.5 ${batchLoading ? 'animate-spin' : ''}`} />
                    <span>Batch Approve ({selectedPendingRequests.length})</span>
                  </button>
                </div>
              </div>
            )}

            {/* Cycle Lockout Notice */}
            {payrollSettings?.is_locked && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-center gap-3 text-rose-800 text-xs">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                <div>
                  <span className="font-bold text-rose-950">
                    Payroll Cycle Locked ({payrollSettings.cycle_name || 'Active Cycle'}):{' '}
                  </span>
                  <span className="text-rose-700">
                    Finance has frozen submissions and approvals for this billing window while disbursals are finalized.
                  </span>
                </div>
              </div>
            )}

            {/* Main Review Table */}
            <div className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden">
              <div className="w-full overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#eff4ff]/50 text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                      {/* Select-All Checkbox Column (rendered ONLY when selectable pending rows exist) */}
                      {showCheckboxColumn && (
                        <th className="py-3 px-4 w-12 text-center align-middle">
                          <input
                            type="checkbox"
                            checked={allPendingSelectedOnPage}
                            onChange={toggleSelectAllPendingOnPage}
                            aria-label="Select all pending requests on this page"
                            className="w-4 h-4 rounded border-slate-300 text-[#800020] focus:ring-[#800020]/30 cursor-pointer"
                          />
                        </th>
                      )}
                      <SortableHeader
                        label="FACULTY BENEFICIARY"
                        sortKey="faculty"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3 px-5 align-middle"
                      />
                      <SortableHeader
                        label="DEPARTMENT"
                        sortKey="department"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3 px-5 align-middle"
                      />
                      <SortableHeader
                        label={<>COURSE &amp; DELIVERABLE</>}
                        sortKey="course"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3 px-5 align-middle"
                      />
                      <SortableHeader
                        label="HOURS"
                        sortKey="hours"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3 px-4 align-middle"
                      />
                      <SortableHeader
                        label="CLASS DATE"
                        sortKey="date"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3 px-5 align-middle"
                      />
                      <th className="py-3 px-5 text-right align-middle">ACTIONS / STATUS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {loading ? (
                      <tr>
                        <td colSpan={tableColSpan} className="py-16 text-center text-slate-400 align-middle">
                          <div className="flex flex-col items-center justify-center gap-2">
                            <RefreshCw className="w-6 h-6 animate-spin text-[#800020]" />
                            <span className="font-medium text-xs">Loading requests queue...</span>
                          </div>
                        </td>
                      </tr>
                    ) : paginatedRequests.length === 0 ? (
                      <tr>
                        <td colSpan={tableColSpan} className="py-16 text-center text-slate-400 align-middle">
                          <div className="flex flex-col items-center justify-center gap-1.5 max-w-md mx-auto">
                            {activeTab === 'PENDING' && !hasActiveNarrowingFilter ? (
                              <>
                                <CheckCircle2 className="w-8 h-8 text-emerald-500/80 mb-0.5" />
                                <h4 className="font-bold text-slate-800 text-sm">
                                  All caught up — no claims awaiting Coordinator review.
                                </h4>
                                <p className="text-xs text-slate-400">
                                  Dean-endorsed extra hours claims ready for Stage 2 approval will appear here automatically.
                                </p>
                              </>
                            ) : (
                              <>
                                <FileText className="w-8 h-8 text-slate-300" />
                                <h4 className="font-bold text-slate-700 text-sm">No requests found</h4>
                                <p className="text-xs text-slate-400">
                                  {hasActiveNarrowingFilter
                                    ? 'No requests match the active search, faculty, or department filter.'
                                    : 'No records exist under this status and cycle selection.'}
                                </p>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      paginatedRequests.map((req) => {
                        const isSelf = isHodSelfRequest(req);
                        const isSelected = selectedRequestIds.has(req.id);
                        const isPending = COORDINATOR_PENDING_STATUSES.has(req.status);
                        const isActing = actionLoadingId === req.id;
                        const isReqLocked = isRequestCycleLocked(req);
                        const { courseCode, courseTitle, deliverable } = formatCoordinatorCourseDisplay(req);
                        const priorCycleInfo = getCoordinatorRowPriorCycleInfo(req, activeCycleInfo.key);

                        return (
                          <tr
                            key={req.id}
                            className={`transition-colors border-b border-slate-100 ${
                              isSelf
                                ? 'bg-slate-50/40 hover:bg-slate-50/80'
                                : isSelected
                                ? 'bg-amber-50/40 hover:bg-amber-50/60'
                                : 'hover:bg-[#f8f9ff]'
                            }`}
                          >
                            {/* Checkbox (only when selectable pending rows exist) */}
                            {showCheckboxColumn && (
                              <td className="py-3.5 px-4 text-center align-middle">
                                {isPending && !isReqLocked ? (
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectRow(req.id)}
                                    aria-label={`Select request for ${req.teacher?.name || 'Faculty Member'}`}
                                    className="w-4 h-4 rounded border-slate-300 text-[#800020] focus:ring-[#800020]/30 cursor-pointer"
                                  />
                                ) : null}
                              </td>
                            )}

                            {/* Faculty Beneficiary */}
                            <td className="py-3.5 px-5 align-middle">
                              <div className="flex flex-col">
                                <span className="text-slate-900 font-semibold text-sm">
                                  {req.teacher?.name || 'Faculty Member'}
                                </span>
                                <span className="text-slate-500 text-xs font-medium">
                                  {req.teacher?.academic_title || 'Lecturer'}
                                </span>
                              </div>
                            </td>

                            {/* Department */}
                            <td className="py-3.5 px-5 whitespace-nowrap align-middle">
                              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold">
                                {req.department || req.teacher?.department?.name || 'Academic Department'}
                              </span>
                            </td>

                            {/* Course & Deliverable (Neutral Slate Code Pill + Deduplicated Title) */}
                            <td className="py-3.5 px-5 align-middle">
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded shrink-0">
                                    {courseCode}
                                  </span>
                                  <span className="font-semibold text-slate-800 text-xs" title={courseTitle}>
                                    {courseTitle}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-400">{deliverable}</div>
                              </div>
                            </td>

                            {/* Hours Breakdown */}
                            <td className="py-3.5 px-4 whitespace-nowrap align-middle">
                              <div className="flex flex-col gap-1">
                                <span className="font-extrabold text-[#800020] text-sm font-mono tabular-nums">
                                  {Number(req.hours).toFixed(1)} hrs
                                </span>
                                {(req.is_special_condition ||
                                  req.dynamic_exceeds_cap ||
                                  checkCoordinatorRowDynamicallyExceedsCap(req, requests)) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const isSpecial = checkCoordinatorRowDynamicallyExceedsCap(
                                        req,
                                        requests
                                      );
                                      setSelectedDetailClaim({
                                        ...req,
                                        is_special_condition: Boolean(
                                          req.is_special_condition || isSpecial
                                        ),
                                        dynamic_exceeds_cap: isSpecial,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-300 font-bold text-[10px] shadow-2xs w-fit cursor-pointer hover:bg-amber-100 transition-colors"
                                    title={
                                      req.special_condition_reason ||
                                      'This request exceeds the weekly instructional cap and was submitted under a special condition exception.'
                                    }
                                  >
                                    <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                                    <span>Special Exception</span>
                                  </button>
                                )}
                              </div>
                            </td>

                            {/* Date */}
                            <td className="py-3.5 px-5 whitespace-nowrap align-middle">
                              <div className="flex flex-col">
                                <span className="font-semibold text-slate-800 text-xs">
                                  {new Date(req.date).toLocaleDateString('en-US', {
                                    month: 'short',
                                    day: '2-digit',
                                    year: 'numeric',
                                  })}
                                </span>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <span className="text-[10px] text-slate-400">
                                    {new Date(req.date).toLocaleDateString('en-US', {
                                      weekday: 'short',
                                    })}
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
                            </td>

                            {/* Actions / Status (Eye icon pinned flush-right) */}
                            <td className="py-3.5 px-5 text-right whitespace-nowrap align-middle">
                              {isPending ? (
                                isReqLocked ? (
                                  <div className="flex items-center justify-end gap-2 w-full">
                                    <span
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-500 text-xs font-bold border border-slate-200 cursor-not-allowed"
                                      title="Payroll cycle locked by Finance. Approvals frozen."
                                    >
                                      <Lock className="w-3.5 h-3.5 text-rose-500" />
                                      <span>Cycle Locked</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const isSpecial = checkCoordinatorRowDynamicallyExceedsCap(
                                          req,
                                          requests
                                        );
                                        setSelectedDetailClaim({
                                          ...req,
                                          is_special_condition: Boolean(
                                            req.is_special_condition || isSpecial
                                          ),
                                          dynamic_exceeds_cap: isSpecial,
                                        });
                                      }}
                                      className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200 transition-all shadow-2xs hover:border-slate-300 cursor-pointer shrink-0"
                                      title="View claim details, breakdown, and HoD notes"
                                      aria-label="View Details"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-center justify-end gap-2 w-full">
                                    <button
                                      type="button"
                                      onClick={() => handleApprove([req.id])}
                                      disabled={isActing}
                                      className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-2xs hover:shadow active:scale-95 cursor-pointer disabled:opacity-50 shrink-0"
                                      title="Accept and approve extra hours claim"
                                    >
                                      <CheckCircle2
                                        className={`w-3.5 h-3.5 ${isActing ? 'animate-spin' : ''}`}
                                      />
                                      <span>Accept</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => openRejectionModal([req])}
                                      disabled={isActing}
                                      className="inline-flex items-center gap-1 px-2 h-7 rounded-lg bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold border border-rose-200 transition-all shadow-2xs hover:border-rose-300 active:scale-95 cursor-pointer disabled:opacity-50 shrink-0"
                                      title="Reject request with optional reason"
                                    >
                                      <XCircle className="w-3.5 h-3.5 text-rose-600" />
                                      <span>Reject</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        const isSpecial = checkCoordinatorRowDynamicallyExceedsCap(
                                          req,
                                          requests
                                        );
                                        setSelectedDetailClaim({
                                          ...req,
                                          is_special_condition: Boolean(
                                            req.is_special_condition || isSpecial
                                          ),
                                          dynamic_exceeds_cap: isSpecial,
                                        });
                                      }}
                                      className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200 hover:border-slate-300 transition-all shadow-2xs cursor-pointer shrink-0"
                                      title="View claim details, breakdown, and HoD notes"
                                      aria-label="View Details"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )
                              ) : COORDINATOR_APPROVED_STATUSES.has(req.status) ? (
                                <div className="flex items-center justify-end gap-2 w-full">
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                    {req.status === 'PAID' ? 'Paid / Finalized' : 'Approved'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const isSpecial = checkCoordinatorRowDynamicallyExceedsCap(
                                        req,
                                        requests
                                      );
                                      setSelectedDetailClaim({
                                        ...req,
                                        is_special_condition: Boolean(
                                          req.is_special_condition || isSpecial
                                        ),
                                        dynamic_exceeds_cap: isSpecial,
                                      });
                                    }}
                                    className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200 transition-all shadow-2xs hover:border-slate-300 cursor-pointer shrink-0"
                                    title="View full claim details"
                                    aria-label="View Details"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-end gap-2 w-full">
                                  <div className="flex flex-col items-end gap-1">
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold">
                                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                      {req.rejected_by_role === 'DEAN' ||
                                      req.status === 'REJECTED_BY_DEAN'
                                        ? 'Rejected by Dean'
                                        : 'Rejected'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setViewRejectionReasonRequest(req)}
                                      className="text-[11px] text-slate-400 hover:text-slate-700 underline underline-offset-2 transition-colors cursor-pointer"
                                    >
                                      View Reason
                                    </button>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const isSpecial = checkCoordinatorRowDynamicallyExceedsCap(
                                        req,
                                        requests
                                      );
                                      setSelectedDetailClaim({
                                        ...req,
                                        is_special_condition: Boolean(
                                          req.is_special_condition || isSpecial
                                        ),
                                        dynamic_exceeds_cap: isSpecial,
                                      });
                                    }}
                                    className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200 transition-all shadow-2xs hover:border-slate-300 cursor-pointer shrink-0"
                                    title="View full claim details"
                                    aria-label="View Details"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Table Pagination Bar (Hidden cleanly when filtered results === 0) */}
              {sortedRequests.length > 0 && (
                <div className="p-4 px-6 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <div>
                    Showing{' '}
                    <span className="font-semibold text-slate-800">
                      {(currentPage - 1) * pageSize + 1}
                    </span>{' '}
                    to{' '}
                    <span className="font-semibold text-slate-800">
                      {Math.min(currentPage * pageSize, sortedRequests.length)}
                    </span>{' '}
                    of <span className="font-semibold text-slate-800">{sortedRequests.length}</span>{' '}
                    requests
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Previous
                    </button>

                    <span className="font-semibold text-slate-800 bg-slate-50 px-3 py-1 rounded-lg border border-slate-200 text-xs tabular-nums">
                      Page {currentPage} of {totalPages}
                    </span>

                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Rejection Confirmation Modal (Single & Bulk) */}
      {rejectionModal.isOpen && rejectionModal.requests.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-950/50 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden my-auto animate-in zoom-in-95 duration-200">
            <div className="shrink-0 px-6 py-4 border-b border-slate-100 flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-700 flex items-center justify-center border border-rose-100">
                  <AlertTriangle className="w-5 h-5 text-rose-600" />
                </div>
                <div>
                  <h3 className="font-headline font-bold text-lg text-[#0b1c30]">
                    {rejectionModal.requests.length > 1
                      ? `Reject ${rejectionModal.requests.length} Extra Hours Claims`
                      : 'Reject Extra Hours Claim'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Institutional decision by Academic Coordinator
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setRejectionModal({ isOpen: false, requests: [], reason: '', submitting: false })
                }
                className="text-slate-400 hover:text-slate-600 text-lg p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {rejectionModal.requests.length === 1 ? (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Faculty Beneficiary:</span>
                    <span className="font-bold text-[#0b1c30]">
                      {rejectionModal.requests[0].teacher?.name || 'Faculty Member'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Department:</span>
                    <span className="font-semibold text-slate-800">
                      {rejectionModal.requests[0].department ||
                        rejectionModal.requests[0].teacher?.department?.name ||
                        'Academic Division'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Submitted By (HoD):</span>
                    <span className="font-semibold text-slate-800">
                      {rejectionModal.requests[0].submitted_by?.name || 'Head of Department'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium">Claim Details:</span>
                    <span className="font-mono font-bold text-[#800020]">
                      {rejectionModal.requests[0].hours} hrs •{' '}
                      {rejectionModal.requests[0].course_code || 'GEN'}
                    </span>
                  </div>

                  {rejectionModal.requests[0].is_special_condition && (
                    <div className="mt-2 p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5 text-xs">
                      <div className="flex items-center gap-1.5 font-bold text-amber-950">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Over-Cap Special Request</span>
                      </div>
                      <div className="text-[11px] font-mono text-amber-900">
                        Requested: {Number(rejectionModal.requests[0].hours).toFixed(1)} hrs | Teacher
                        Cap:{' '}
                        {rejectionModal.requests[0].teacher?.max_weekly_hours != null
                          ? rejectionModal.requests[0].teacher.max_weekly_hours
                          : 8}{' '}
                        hrs
                      </div>
                      {rejectionModal.requests[0].special_condition_reason && (
                        <div className="text-[11px] text-amber-950 bg-white/90 p-2 rounded-lg border border-amber-200">
                          <strong className="text-amber-900">HoD Justification: </strong>
                          <span className="italic">
                            &ldquo;{rejectionModal.requests[0].special_condition_reason}&rdquo;
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1.5 text-xs">
                  <div className="font-bold text-slate-800">
                    {rejectionModal.requests.length} pending claims selected
                  </div>
                  <div className="text-slate-500">
                    Total hours:{' '}
                    <span className="font-mono font-bold text-[#800020]">
                      {rejectionModal.requests
                        .reduce((sum, r) => sum + Number(r.hours || 0), 0)
                        .toFixed(1)}{' '}
                      hrs
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  Rejection Reason (Optional Note)
                </label>
                <textarea
                  value={rejectionModal.reason}
                  onChange={(e) =>
                    setRejectionModal((prev) => ({ ...prev, reason: e.target.value }))
                  }
                  placeholder="Enter justification or feedback for the HoD and faculty member..."
                  rows={3}
                  className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:bg-white transition-all resize-none"
                />
                <span className="text-[11px] text-slate-400 block">
                  This note will be visible to the teacher and their Head of Department.
                </span>
              </div>
            </div>

            <div className="shrink-0 px-6 py-4 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() =>
                  setRejectionModal({ isOpen: false, requests: [], reason: '', submitting: false })
                }
                disabled={rejectionModal.submitting}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRejection}
                disabled={rejectionModal.submitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-all shadow-md hover:shadow-lg active:scale-95 cursor-pointer disabled:opacity-50"
              >
                {rejectionModal.submitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {rejectionModal.requests.length > 1
                    ? `Confirm Reject (${rejectionModal.requests.length})`
                    : 'Confirm Rejection'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* View Rejection Reason Modal */}
      {viewRejectionReasonRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full max-h-[88vh] flex flex-col overflow-hidden my-auto animate-in zoom-in-95 duration-200">
            <div className="shrink-0 px-6 py-4 flex items-start justify-between gap-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-700 shrink-0">
                  <XCircle className="w-5 h-5 text-rose-600" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Rejection Feedback</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Review feedback for this extra hours claim
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewRejectionReasonRequest(null)}
                className="text-slate-400 hover:text-slate-600 rounded-lg p-1 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 text-[10px] uppercase font-semibold">Faculty</span>
                  <span className="font-semibold text-slate-800">
                    {viewRejectionReasonRequest.teacher?.name || 'Faculty Member'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 text-[10px] uppercase font-semibold">Department</span>
                  <span className="text-slate-600">
                    {viewRejectionReasonRequest.department ||
                      viewRejectionReasonRequest.teacher?.department?.name ||
                      'Academic Department'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 text-[10px] uppercase font-semibold">Session Date</span>
                  <span className="font-mono text-slate-700">{viewRejectionReasonRequest.date}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 text-[10px] uppercase font-semibold">Hours</span>
                  <span className="font-mono font-bold text-slate-800">
                    {Number(viewRejectionReasonRequest.hours).toFixed(1)} hrs
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block">
                  Rejection Reason &amp; Comments
                </span>
                <div className="p-3.5 rounded-xl bg-rose-50/60 border border-rose-200 text-slate-800 text-xs leading-relaxed whitespace-pre-wrap">
                  {extractRejectionNote(
                    viewRejectionReasonRequest.notes,
                    viewRejectionReasonRequest.rejection_reason
                  ) || 'No formal rejection feedback provided.'}
                </div>
              </div>
            </div>

            <div className="shrink-0 px-6 py-3.5 flex justify-end border-t border-slate-100 bg-slate-50/80">
              <button
                type="button"
                onClick={() => setViewRejectionReasonRequest(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
              >
                Close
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
        mode="coordinator"
        existingRequests={requests}
        onApprove={(id) => handleApprove([id])}
        onReject={(claim) => openRejectionModal([claim as CoordinatorRequest])}
        isActingLoading={Boolean(actionLoadingId)}
      />

      {/* Currency Settings Modal */}
      {canViewCurrency && systemSettings && (
        <CurrencySettingsModal
          isOpen={isCurrencyModalOpen}
          onClose={() => setIsCurrencyModalOpen(false)}
          exchangeRate={systemSettings.exchange_rate || 150000}
          onSave={async (newRate) => {
            const ok = await updateSystemSettings({ exchange_rate: newRate });
            if (ok) {
              setSystemSettings((prev) => (prev ? { ...prev, exchange_rate: newRate } : null));
              showToast(
                'Currency Updated',
                `System exchange rate updated to ${(newRate / 100).toLocaleString()} IQD / $1.`
              );
              loadData();
            }
          }}
          financeCanEditExchange={canEditCurrency}
        />
      )}

      {/* Cycle Configuration & System Lock Modal */}
      {canManageCycles && payrollSettings && (
        <CycleSettingsModal
          isOpen={isCycleModalOpen}
          onClose={() => setIsCycleModalOpen(false)}
          settings={payrollSettings}
          onSave={handleSaveCycleSettings}
        />
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900 text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 border border-slate-800 animate-in slide-in-from-bottom-5 duration-300">
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          ) : toastMessage.type === 'error' ? (
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 text-xs">
            <h5 className="font-bold text-white">{toastMessage.title}</h5>
            <p className="text-slate-300 mt-0.5 leading-relaxed">{toastMessage.desc}</p>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
