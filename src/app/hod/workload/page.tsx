'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { createTimesheet } from '@/lib/services/hodService';
import { getPayrollSettings } from '@/lib/services/payrollSettingsService';
import { getAcademicRates } from '@/lib/services/rateService';
import { getSystemSettings } from '@/lib/services/systemSettingsService';
import { formatCurrencyAmount } from '@/lib/utils/currency';
import {
  AcademicRate,
  UniversityUser,
  Department,
  Timesheet,
  PayrollSettings,
} from '@/types/database';
import {
  Clock,
  AlertTriangle,
  Users,
  Search,
  CheckCircle2,
  CalendarRange,
  Building2,
  Layers,
  Hourglass,
  Lock,
  Banknote,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useSession } from '@/lib/context/SessionContext';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';
import { LogExtraHoursModal } from '@/components/hod/LogExtraHoursModal';
import { WeeklyWorkloadMatrixTable } from '@/components/hod/WeeklyWorkloadMatrixTable';
import {
  buildDepartmentWorkloadMatrix,
  buildWorkloadCycleOptions,
  FacultyWorkloadRow,
} from '@/lib/utils/workloadMatrix';

type StaffQuickFilter = 'ALL' | 'OVER_CAP' | 'ACTIVE' | 'AVAILABLE';

export default function HodWeeklyWorkloadPage() {
  const session = useSession();
  const [hodUser, setHodUser] = useState<UniversityUser>(
    {
      id: '',
      name: 'Head of Department',
      email: '',
      academic_title: '',
      role: 'HOD',
      department_id: null,
      employment_type: 'FULL_TIME',
      staff_id: '',
      avatar_url: null,
      is_active: true,
    } as UniversityUser
  );

  const [managedDepartments, setManagedDepartments] = useState<Department[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('ALL');
  const [department, setDepartment] = useState<Department>({
    id: '',
    name: 'Academic Department',
    code: 'DEPT',
    faculty: 'Academic Faculty',
  });

  const [departmentFaculty, setDepartmentFaculty] = useState<UniversityUser[]>([]);
  const [teachers, setTeachers] = useState<UniversityUser[]>([]);
  const [timesheets, setTimesheets] = useState<Timesheet[]>([]);
  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings | null>(null);
  const [academicRates, setAcademicRates] = useState<AcademicRate[]>([]);
  const [currency, setCurrency] = useState<'USD' | 'IQD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState<number>(152000);
  const [isLoading, setIsLoading] = useState(true);

  // Cycle & filter state
  const [selectedCycleId, setSelectedCycleId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<StaffQuickFilter>('ALL');

  // Quick-submit modal state
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [quickSubmitTeacherId, setQuickSubmitTeacherId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const showToast = useCallback((title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  }, []);

  const userPerms = (session.user?.custom_permissions || {}) as Record<string, boolean>;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getPayrollSettings().catch(() => null),
      getAcademicRates().catch(() => []),
      getSystemSettings().catch(() => null),
    ]).then(([pSettings, rates, sysSettings]) => {
      if (cancelled) return;
      if (pSettings) setPayrollSettings(pSettings);
      if (Array.isArray(rates)) setAcademicRates(rates);
      if (sysSettings) {
        setCurrency(sysSettings.base_currency === 'USD' ? 'USD' : 'IQD');
        if (sysSettings.exchange_rate) {
          setExchangeRate(Number(sysSettings.exchange_rate));
        }
      }
    });

    const handleCurrencyUpdate = () => {
      getSystemSettings()
        .then((sysSettings) => {
          if (cancelled || !sysSettings) return;
          setCurrency(sysSettings.base_currency === 'USD' ? 'USD' : 'IQD');
          if (sysSettings.exchange_rate) {
            setExchangeRate(Number(sysSettings.exchange_rate));
          }
        })
        .catch(() => {});
    };

    window.addEventListener('tius_currency_settings_updated', handleCurrencyUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener('tius_currency_settings_updated', handleCurrencyUpdate);
    };
  }, []);

  // Scoped department data fetch (mirrors /hod and /hod/requests, strictly excluding rates/salary data)
  useEffect(() => {
    let ignore = false;
    const supabase = createClient();

    async function fetchWorkloadData() {
      try {
        setIsLoading(true);

        let activeEmail = session.user?.email || '';
        if (!activeEmail && typeof window !== 'undefined') {
          const simMatch = document.cookie.match(/tius_simulated_user=([^;]+)/);
          if (simMatch) {
            try {
              const decoded = simMatch[1].includes('%')
                ? decodeURIComponent(simMatch[1])
                : simMatch[1];
              const parsed = JSON.parse(decoded);
              if (parsed?.email) activeEmail = parsed.email;
            } catch {}
          }
          if (!activeEmail) {
            const storedEmail = localStorage.getItem('tius_session_email');
            if (storedEmail) {
              activeEmail = storedEmail;
            } else {
              const cookieMatch = document.cookie.match(/tius_session=([^;]+)/);
              if (cookieMatch) {
                try {
                  const decoded = cookieMatch[1].includes('%')
                    ? decodeURIComponent(cookieMatch[1])
                    : cookieMatch[1];
                  const parsed = JSON.parse(decoded);
                  if (parsed?.email) activeEmail = parsed.email;
                } catch {}
              }
            }
          }
        }

        const { data: deptRows } = await supabase
          .from('departments')
          .select('id, name, code, faculty, faculty_id')
          .order('name');
        const allDeptsList = (deptRows || []) as Department[];

        let hodQuery = supabase
          .from('users')
          .select(
            'id, name, email, role, roles, academic_title, employment_type, max_weekly_hours, hourly_rate, department_id, department_ids, departments, managed_department_ids, managed_faculty_id, staff_id, avatar_url, is_active, department:departments(id, name, code, faculty, faculty_id)'
          );
        if (activeEmail) {
          hodQuery = hodQuery.ilike('email', activeEmail);
        } else {
          hodQuery = hodQuery.or('role.eq.HOD,roles.cs.{HOD}').limit(1);
        }

        const { data: hodData } = await hodQuery;
        const hodProfile = Array.isArray(hodData) ? hodData[0] : hodData;

        let targetDeptIds: string[] = [];
        if (hodProfile) {
          const deptIdSet = new Set<string>();
          if (Array.isArray(hodProfile.managed_department_ids)) {
            hodProfile.managed_department_ids.filter(Boolean).forEach((id: string) => deptIdSet.add(id));
          }
          if (hodProfile.id) {
            const { data: dhRows } = await supabase
              .from('department_heads')
              .select('department_id')
              .eq('user_id', hodProfile.id);
            if (dhRows) {
              dhRows.forEach((d: { department_id: string }) => d.department_id && deptIdSet.add(d.department_id));
            }
          }
          if (deptIdSet.size === 0 && Array.isArray(hodProfile.department_ids)) {
            hodProfile.department_ids.filter(Boolean).forEach((id: string) => deptIdSet.add(id));
          }
          if (deptIdSet.size === 0 && hodProfile.department_id) {
            deptIdSet.add(hodProfile.department_id);
          }

          targetDeptIds = Array.from(deptIdSet);
          hodProfile.managed_department_ids = targetDeptIds;

          if (!ignore) {
            setHodUser(hodProfile as unknown as UniversityUser);
          }

          const resolvedDepts = allDeptsList.filter((d) => targetDeptIds.includes(d.id));
          if (!ignore) {
            setManagedDepartments(resolvedDepts);
            if (resolvedDepts.length === 1) {
              setSelectedDeptId(resolvedDepts[0].id);
              setDepartment(resolvedDepts[0]);
            } else if (resolvedDepts.length > 1) {
              setSelectedDeptId((prev) =>
                prev && (prev === 'ALL' || resolvedDepts.some((d) => d.id === prev))
                  ? prev
                  : 'ALL'
              );
              setDepartment({
                id: 'MULTI',
                name: resolvedDepts.map((d) => d.name).join(' • '),
                code: 'MULTI',
                faculty: 'Academic Faculties',
              });
            } else if (hodProfile.department) {
              const deptObj = Array.isArray(hodProfile.department)
                ? hodProfile.department[0]
                : hodProfile.department;
              if (deptObj) setDepartment(deptObj as Department);
            }
          }
        }

        // Fetch department faculty with official academic title & rate fallback fields (matching /finance)
        const FACULTY_SAFE_SELECT =
          'id, name, email, role, roles, academic_title, employment_type, max_weekly_hours, hourly_rate, department_id, department_ids, departments, staff_id, avatar_url, is_active, department:departments(id, name, code, faculty, faculty_id)';

        let facultyQuery = supabase
          .from('users')
          .select(FACULTY_SAFE_SELECT)
          .eq('is_active', true);

        if (targetDeptIds.length > 0) {
          facultyQuery = facultyQuery.in('department_id', targetDeptIds);
        } else {
          facultyQuery = facultyQuery.in('role', ['TEACHER', 'COORDINATOR', 'DEAN', 'VICE_DEAN', 'HOD']);
        }

        const { data: facultyData } = await facultyQuery.order('name', { ascending: true });
        const mergedFacultyMap = new Map<string, UniversityUser>();
        for (const f of (facultyData || []) as unknown as UniversityUser[]) {
          if (f.role === 'SUPER_ADMIN') continue;
          mergedFacultyMap.set(f.id, f);
        }
        if (hodProfile?.id && !mergedFacultyMap.has(hodProfile.id)) {
          mergedFacultyMap.set(hodProfile.id, hodProfile as unknown as UniversityUser);
        }

        const mergedFaculty = Array.from(mergedFacultyMap.values());
        if (!ignore) {
          setTeachers(mergedFaculty);
          setDepartmentFaculty(mergedFaculty);
        }

        // Fetch department timesheets strictly without pay-rate or currency columns
        let fetchedTimesheets: Timesheet[] = [];
        if (targetDeptIds.length > 0 || mergedFaculty.length > 0) {
          const isUuid = (val: string) =>
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
          const deptNames = [
            ...(Array.isArray(hodProfile?.departments)
              ? hodProfile.departments
              : hodProfile?.departments
              ? [hodProfile.departments]
              : []),
            ...targetDeptIds.filter((id) => !isUuid(id)),
          ].filter(Boolean);
          const uuidDeptIds = targetDeptIds.filter(isUuid);
          const teacherIds = mergedFaculty.map((t) => t.id).filter(Boolean);

          const orClauses: string[] = [];
          if (deptNames.length > 0) {
            orClauses.push(`department.in.(${deptNames.map((n) => `"${n}"`).join(',')})`);
          }
          if (uuidDeptIds.length > 0) {
            orClauses.push(`department_id.in.(${uuidDeptIds.join(',')})`);
          }
          if (teacherIds.length > 0) {
            orClauses.push(`teacher_id.in.(${teacherIds.join(',')})`);
          }

          let tsQuery = supabase
            .from('timesheets')
            .select(
              `id, teacher_id, submitted_by_id, hod_id, department_id, department, date, hours, status, course_code, course_activity, session_type, notes, is_special_condition, special_condition_reason, billing_cycle_id, created_at, teacher:users!timesheets_teacher_id_fkey(${FACULTY_SAFE_SELECT})`
            )
            .order('created_at', { ascending: false })
            .order('date', { ascending: false });

          if (orClauses.length > 0) {
            tsQuery = tsQuery.or(orClauses.join(','));
          }

          const { data: tsRows, error: tsError } = await tsQuery;
          if (tsError) {
            console.error('[HoD Weekly Workload] Failed to load timesheets:', tsError.message || tsError);
          } else {
            fetchedTimesheets = (tsRows || []) as unknown as Timesheet[];
          }
        }
        if (!ignore) setTimesheets(fetchedTimesheets);
      } catch (err) {
        console.error('[HoD Weekly Workload] Failed to load department workload:', err);
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    fetchWorkloadData();

    let debounceTimer: NodeJS.Timeout | null = null;
    const channel = supabase
      .channel('realtime-hod-workload')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'timesheets' },
        () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            fetchWorkloadData();
          }, 350);
        }
      )
      .subscribe();

    return () => {
      ignore = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [session.user?.id, session.user?.email]);

  // Scope department object, faculty, and timesheets for multi-department HoDs
  const activeDepartmentObj = useMemo(() => {
    if (selectedDeptId === 'ALL') return department;
    return managedDepartments.find((d) => d.id === selectedDeptId) || department;
  }, [selectedDeptId, managedDepartments, department]);

  const scopedFaculty = useMemo(() => {
    if (selectedDeptId === 'ALL') return departmentFaculty;
    const targetDept = managedDepartments.find((d) => d.id === selectedDeptId);
    const targetName = targetDept?.name?.toLowerCase();
    return departmentFaculty.filter((f) => {
      if (f.department_id === selectedDeptId) return true;
      if (Array.isArray(f.department_ids) && f.department_ids.includes(selectedDeptId)) return true;
      if (targetName && f.department?.name?.toLowerCase() === targetName) return true;
      if (
        targetName &&
        Array.isArray(f.departments) &&
        f.departments.some((d) => d.toLowerCase() === targetName)
      ) {
        return true;
      }
      return false;
    });
  }, [departmentFaculty, selectedDeptId, managedDepartments]);

  const scopedTimesheets = useMemo(() => {
    if (selectedDeptId === 'ALL') return timesheets;
    const targetDept = managedDepartments.find((d) => d.id === selectedDeptId);
    const targetName = targetDept?.name?.toLowerCase();
    return timesheets.filter((t) => {
      if (t.department_id === selectedDeptId) return true;
      if (targetName && t.department && t.department.toLowerCase().includes(targetName)) return true;
      if (t.teacher?.department_id === selectedDeptId) return true;
      return false;
    });
  }, [timesheets, selectedDeptId, managedDepartments]);

  // Billing cycle options (Active cycle first, followed by closed past cycles)
  const cycleOptions = useMemo(
    () => buildWorkloadCycleOptions(scopedTimesheets),
    [scopedTimesheets]
  );

  const selectedCycleOption = useMemo(() => {
    return cycleOptions.find((c) => c.id === selectedCycleId) || cycleOptions[0];
  }, [cycleOptions, selectedCycleId]);

  const cycleSelectOptions: CustomSelectOption[] = useMemo(
    () =>
      cycleOptions.map((c) => ({
        value: c.id,
        label: c.label,
      })),
    [cycleOptions]
  );

  // Build full workload & payout matrix for selected billing cycle (single source of truth matching /finance)
  const matrix = useMemo(() => {
    return buildDepartmentWorkloadMatrix(
      scopedFaculty,
      scopedTimesheets,
      selectedCycleOption.cycle,
      { academicRates, exchangeRate }
    );
  }, [scopedFaculty, scopedTimesheets, selectedCycleOption, academicRates, exchangeRate]);

  // Apply search & quick-filter pills before passing to sortable table
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matrix.rows.filter((row) => {
      if (quickFilter === 'OVER_CAP' && !row.hasOverCap) return false;
      if (quickFilter === 'ACTIVE' && row.cycleTotalHours <= 0) return false;
      if (quickFilter === 'AVAILABLE' && row.cycleTotalHours > 0) return false;

      if (q) {
        return (
          row.name.toLowerCase().includes(q) ||
          row.email.toLowerCase().includes(q) ||
          row.academicTitle.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [matrix.rows, quickFilter, searchQuery]);

  // Handle Quick Submit '+' action from any faculty row
  const handleQuickSubmit = useCallback((faculty: FacultyWorkloadRow) => {
    setQuickSubmitTeacherId(faculty.teacherId);
    setIsLogModalOpen(true);
  }, []);

  const handleLogExtraHours = async (data: {
    teacher_id: string;
    submitted_by_id?: string;
    date: string;
    hours: number;
    course_code?: string;
    course_activity?: string;
    session_type?: string;
    notes?: string;
    hod_id: string;
    department?: string;
    department_id?: string;
    is_special_condition?: boolean;
    special_condition_reason?: string;
  }) => {
    const res = await createTimesheet({
      ...data,
      submitted_by_id: data.submitted_by_id || hodUser.id,
      department_id:
        data.department_id || (selectedDeptId !== 'ALL' ? selectedDeptId : undefined),
    });

    if (res.success && res.timesheet) {
      const teacherObj =
        scopedFaculty.find((t) => t.id === data.teacher_id) ||
        teachers.find((t) => t.id === data.teacher_id) ||
        hodUser;

      const enriched: Timesheet = {
        ...res.timesheet,
        teacher: teacherObj,
      };

      setTimesheets((prev) => [enriched, ...prev.filter((t) => t.id !== enriched.id)]);

      const destText =
        res.timesheet.status === 'PENDING_DEAN'
          ? 'Pending Faculty Dean Endorsement'
          : 'Pending Academic Coordinator Approval';

      showToast(
        'Extra Hours Submitted',
        `${Number(data.hours).toFixed(1)} hrs submitted for ${teacherObj.name} (${destText}).`
      );
    } else {
      throw new Error(res.error || 'Could not submit extra hours request.');
    }
  };

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeItem="hod-workload" />

      <div className="portal-content-offset">
        <Header
          breadcrumbCategory="Department Management"
          breadcrumbPage="Weekly Workload"
          activeViewLabel={session.activeViewLabel || 'Head of Department'}
          customPermissions={userPerms}
        />

        <main className="w-full pt-20 pb-20 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Page Header + Read-Only Billing Cycle Switcher */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-1">
              <div className="space-y-1">
                <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
                  Department Weekly Workload
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 font-medium">
                  Weekly instructional load and cap compliance for{' '}
                  <span className="font-semibold text-[#540225]">{activeDepartmentObj.name}</span>
                </p>
              </div>

              {/* Read-Only Billing Cycle Dropdown */}
              <div className="w-full sm:w-72 shrink-0">
                <label className="sr-only">Billing Cycle</label>
                <CustomSelect
                  value={selectedCycleOption.id}
                  onChange={setSelectedCycleId}
                  options={cycleSelectOptions}
                  placeholder="Select Billing Cycle..."
                  searchable={false}
                  triggerClassName="h-10 bg-white border-slate-200 shadow-2xs font-semibold text-xs text-slate-800"
                />
              </div>
            </div>

            {/* Closed Cycle Notice */}
            {!selectedCycleOption.isActive && (
              <div className="p-3.5 rounded-2xl bg-slate-100 border border-slate-200 flex items-center gap-2.5 text-xs text-slate-700">
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  Viewing closed historical period{' '}
                  <strong className="text-slate-900">{selectedCycleOption.rangeLabel}</strong> (read-only). Switch back to the active cycle to submit new extra hours.
                </span>
              </div>
            )}

            {/* Multi-Department Selector (only shown when HoD manages multiple departments) */}
            {managedDepartments.length > 1 && (
              <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0b1c30]">
                  <Building2 className="w-4 h-4 text-[#540225]" />
                  <span>Department Scope</span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSelectedDeptId('ALL')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                      selectedDeptId === 'ALL'
                        ? 'bg-[#540225] text-white shadow-xs'
                        : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>All Departments ({managedDepartments.length})</span>
                  </button>
                  {managedDepartments.map((dept) => (
                    <button
                      key={dept.id}
                      type="button"
                      onClick={() => setSelectedDeptId(dept.id)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                        selectedDeptId === dept.id
                          ? 'bg-[#540225] text-white shadow-xs'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>{dept.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Top KPI Row (5 Responsive Cards including Est. Cycle Payout) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {/* Card 1: Department Cycle Hours */}
              <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-100 flex flex-col justify-between space-y-3 hover:shadow-md transition-shadow">
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <span className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
                      Department Cycle Hours
                    </span>
                    <div className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] leading-none pt-1 font-mono">
                      {matrix.summary.departmentCycleHours.toFixed(1)}{' '}
                      <span className="text-sm text-slate-400 font-normal font-sans">hrs</span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-pink-50 flex items-center justify-center text-[#540225] border border-pink-100">
                    <Clock className="w-5 h-5 text-[#721c3b]" />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {matrix.summary.departmentApprovedHours.toFixed(1)}h approved &bull;{' '}
                  {matrix.summary.departmentPendingHours.toFixed(1)}h pending
                </p>
              </div>

              {/* Card 2: Pending Review */}
              <div
                className={`p-5 rounded-2xl shadow-xs border flex flex-col justify-between space-y-3 transition-shadow hover:shadow-md ${
                  matrix.summary.departmentPendingHours > 0
                    ? 'bg-amber-50/60 border-amber-200'
                    : 'bg-white border-slate-100'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <span className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                      Pending Review
                    </span>
                    <div
                      className={`font-headline text-2xl sm:text-3xl font-bold leading-none pt-1 font-mono ${
                        matrix.summary.departmentPendingHours > 0 ? 'text-[#7c5800]' : 'text-[#0b1c30]'
                      }`}
                    >
                      {matrix.summary.departmentPendingHours.toFixed(1)}{' '}
                      <span className="text-sm text-slate-400 font-normal font-sans">hrs</span>
                    </div>
                  </div>
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
                      matrix.summary.departmentPendingHours > 0
                        ? 'bg-amber-100 text-amber-800 border-amber-300'
                        : 'bg-slate-50 text-slate-400 border-slate-200'
                    }`}
                  >
                    <Hourglass className="w-5 h-5" />
                  </div>
                </div>
                <p className="text-[11px] text-slate-600">
                  Awaiting Dean or Academic Coordinator approval.
                </p>
              </div>

              {/* Card 3: Over-Cap Staff */}
              <div
                className={`p-5 rounded-2xl shadow-xs border flex flex-col justify-between space-y-3 transition-shadow hover:shadow-md ${
                  matrix.summary.overCapStaffCount > 0
                    ? 'bg-rose-50/50 border-rose-200'
                    : 'bg-white border-slate-100'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <span className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                      Over-Cap Staff
                    </span>
                    <div
                      className={`font-headline text-2xl sm:text-3xl font-bold leading-none pt-1 font-mono ${
                        matrix.summary.overCapStaffCount > 0 ? 'text-rose-700' : 'text-[#0b1c30]'
                      }`}
                    >
                      {matrix.summary.overCapStaffCount}{' '}
                      <span className="text-sm text-slate-400 font-normal font-sans">
                        {matrix.summary.overCapStaffCount === 1 ? 'faculty' : 'staff'}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
                      matrix.summary.overCapStaffCount > 0
                        ? 'bg-rose-100 text-rose-700 border-rose-200'
                        : 'bg-slate-50 text-slate-400 border-slate-200'
                    }`}
                  >
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                </div>
                <p className="text-[11px] text-slate-600">
                  {matrix.summary.totalOverCapHours > 0
                    ? `+${matrix.summary.totalOverCapHours.toFixed(1)}h total over weekly caps`
                    : 'All staff currently within weekly caps.'}
                </p>
              </div>

              {/* Card 4: Available Staff (0h) */}
              <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-100 flex flex-col justify-between space-y-3 hover:shadow-md transition-shadow">
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <span className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
                      Available Staff (0h)
                    </span>
                    <div className="font-headline text-2xl sm:text-3xl font-bold text-emerald-700 leading-none pt-1 font-mono">
                      {matrix.summary.availableStaffCount}{' '}
                      <span className="text-sm text-slate-400 font-normal font-sans">
                        / {matrix.summary.totalStaffCount}
                      </span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-700 border border-emerald-100">
                    <Users className="w-5 h-5 text-emerald-600" />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Department faculty with 0 hours logged this cycle.
                </p>
              </div>

              {/* Card 5: Est. Cycle Payout */}
              <div className="p-5 rounded-2xl bg-gradient-to-br from-[#540225]/[0.03] to-white shadow-xs border border-[#540225]/15 flex flex-col justify-between space-y-3 hover:shadow-md transition-shadow">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <span className="text-[11px] uppercase tracking-wider text-[#540225]/80 font-bold">
                      Est. Cycle Payout
                    </span>
                    <div className="font-headline text-xl sm:text-2xl font-extrabold text-[#0b1c30] leading-tight pt-1 font-mono tabular-nums truncate">
                      {formatCurrencyAmount(
                        matrix.summary.departmentCyclePay,
                        currency,
                        exchangeRate
                      )}
                    </div>
                    {currency === 'USD' && matrix.summary.departmentCyclePay > 0 && (
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 font-medium">
                        {formatCurrencyAmount(
                          matrix.summary.departmentCyclePay,
                          'IQD',
                          exchangeRate
                        )}
                      </div>
                    )}
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-[#540225]/10 flex items-center justify-center text-[#540225] border border-[#540225]/15 shrink-0">
                    <Banknote className="w-5 h-5 text-[#540225]" />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {formatCurrencyAmount(
                    matrix.summary.departmentApprovedPay,
                    currency,
                    exchangeRate
                  )}{' '}
                  approved
                  {matrix.summary.departmentPendingPay > 0
                    ? ` • ${formatCurrencyAmount(
                        matrix.summary.departmentPendingPay,
                        currency,
                        exchangeRate
                      )} pend.`
                    : ''}
                </p>
              </div>
            </div>

            {/* Filter Toolbar */}
            <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Search */}
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search faculty name or email..."
                  className="w-full h-10 pl-9 pr-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white transition-all"
                />
              </div>

              {/* Quick Filter Pills */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setQuickFilter('ALL')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    quickFilter === 'ALL'
                      ? 'bg-[#540225] text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  All Staff ({matrix.summary.totalStaffCount})
                </button>
                <button
                  type="button"
                  onClick={() => setQuickFilter('OVER_CAP')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    quickFilter === 'OVER_CAP'
                      ? 'bg-rose-700 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Over Cap ({matrix.summary.overCapStaffCount})
                </button>
                <button
                  type="button"
                  onClick={() => setQuickFilter('ACTIVE')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    quickFilter === 'ACTIVE'
                      ? 'bg-blue-700 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Active (&gt;0h) ({matrix.summary.activeStaffCount})
                </button>
                <button
                  type="button"
                  onClick={() => setQuickFilter('AVAILABLE')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    quickFilter === 'AVAILABLE'
                      ? 'bg-emerald-700 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Available (0h) ({matrix.summary.availableStaffCount})
                </button>
              </div>
            </div>

            {/* Unified Weekly Workload Matrix Table */}
            {isLoading ? (
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-16 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
                <CalendarRange className="w-7 h-7 text-[#540225]/50 animate-pulse" />
                <span className="font-semibold text-slate-600">Loading department weekly workload matrix...</span>
              </div>
            ) : (
              <WeeklyWorkloadMatrixTable
                rows={filteredRows}
                weeks={matrix.weeks}
                isClosedCycle={!selectedCycleOption.isActive}
                isCycleLocked={Boolean(payrollSettings?.is_locked)}
                onQuickSubmit={handleQuickSubmit}
                currency={currency}
                exchangeRate={exchangeRate}
              />
            )}
          </div>
        </main>
      </div>

      {/* Existing HoD Extra Hours Submission Modal with Pre-Selected Faculty */}
      <LogExtraHoursModal
        isOpen={isLogModalOpen}
        onClose={() => {
          setIsLogModalOpen(false);
          setQuickSubmitTeacherId(null);
        }}
        teachers={scopedFaculty.length > 0 ? scopedFaculty : teachers}
        hodUser={hodUser}
        hodId={hodUser.id}
        departmentName={activeDepartmentObj.name}
        departments={managedDepartments.map((d) => d.name)}
        departmentObjects={managedDepartments}
        activeDepartmentId={
          selectedDeptId !== 'ALL' ? selectedDeptId : managedDepartments[0]?.id
        }
        preselectedTeacherId={quickSubmitTeacherId}
        onSubmit={handleLogExtraHours}
      />

      {/* Toast Feedback */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-[#0b1c30] text-white p-4 px-5 rounded-2xl shadow-2xl flex items-center gap-3 border border-slate-700 animate-in slide-in-from-bottom duration-200">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <div className="flex flex-col">
            <span className="font-bold text-xs">{toastMessage.title}</span>
            <span className="text-[11px] text-slate-300">{toastMessage.desc}</span>
          </div>
        </div>
      )}
    </div>
  );
}
