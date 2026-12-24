'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { UniversityUser, Department, UserRole, AcademicRate, SystemSettings, Faculty } from '@/types/database';
import { X, ShieldAlert, Check, Building2, GraduationCap } from 'lucide-react';
import {
  getAcademicRates,
  resolveCanonicalHourlyRateIqd,
  DEFAULT_ACADEMIC_RATES,
} from '@/lib/services/rateService';
import { getIqdPerUsd, roundUsd } from '@/lib/utils/currency';
import { getSystemSettings } from '@/lib/services/systemSettingsService';
import { getHierarchyData } from '@/lib/services/hierarchyService';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import {
  CustomSelect,
  CustomMultiSelect,
  CustomSelectOption,
  CustomSelectGroup,
} from '@/components/ui/CustomSelect';
import {
  formatRolesSummaryLabel,
  getEffectiveRoles,
  hasAnyRole,
  isDeanUser,
  isHodUser,
  resolveCanonicalPrimaryRole,
} from '@/lib/utils/roles';

interface EditRoleModalProps {
  user: UniversityUser | null;
  departments: Department[];
  allUsers: UniversityUser[];
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    userId: string,
    newRole: UserRole,
    departmentId?: string | null,
    academicTitle?: string | null,
    hourlyRate?: number | null,
    departmentIds?: string[] | null,
    departmentNames?: string[] | null,
    managedDepartmentIds?: string[] | null,
    maxWeeklyHours?: number | null,
    managedFacultyId?: string | null,
    roles?: UserRole[] | null
  ) => Promise<void>;
}

export function EditRoleModal({
  user,
  departments,
  allUsers,
  isOpen,
  onClose,
  onSave,
}: EditRoleModalProps) {
  const [selectedRoles, setSelectedRoles] = useState<UserRole[]>(['TEACHER']);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [deptLimitWarning, setDeptLimitWarning] = useState<string | null>(null);
  const [academicTitle, setAcademicTitle] = useState<string>('Lecturer');
  const [maxWeeklyHours, setMaxWeeklyHours] = useState<number>(8.0);
  const [rates, setRates] = useState<AcademicRate[]>([]);
  const [saving, setSaving] = useState(false);
  const [sysSettings, setSysSettings] = useState<SystemSettings | null>(null);
  const [facultiesList, setFacultiesList] = useState<Faculty[]>([]);
  const [selectedFacultyId, setSelectedFacultyId] = useState<string>('');
  const [imageError, setImageError] = useState(false);

  const hasDeanRole = selectedRoles.includes('DEAN');
  const hasHodRole = selectedRoles.includes('HOD');
  const isDualDeanHodSelected = hasDeanRole && hasHodRole;
  const primarySelectedRole: UserRole = resolveCanonicalPrimaryRole(selectedRoles);
  const roleDropdownValue = isDualDeanHodSelected ? 'DEAN_HOD' : primarySelectedRole;

  useEffect(() => {
    setImageError(false);
  }, [user?.id, user?.avatar_url]);

  const getInitials = (nameStr?: string) => {
    if (!nameStr) return 'U';
    const parts = nameStr.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'U';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return parts.map((n) => n[0]).join('').slice(0, 2).toUpperCase();
  };

  useEffect(() => {
    async function loadData() {
      try {
        const [fetchedRates, settings, hierarchy] = await Promise.all([
          getAcademicRates(),
          getSystemSettings(),
          getHierarchyData(),
        ]);
        if (fetchedRates && fetchedRates.length > 0) {
          setRates(fetchedRates);
        }
        setSysSettings(settings);
        if (hierarchy?.faculties) {
          setFacultiesList(hierarchy.faculties);
          if (user && isDeanUser(user) && !selectedFacultyId) {
            const match = hierarchy.faculties.find(
              (f: Faculty) => f.dean_user_id === user.id || f.id === user.managed_faculty_id
            );
            if (match) setSelectedFacultyId(match.id);
            else if (hierarchy.faculties[0]) setSelectedFacultyId(hierarchy.faculties[0].id);
          }
        }
      } catch (err) {
        console.error('Error fetching data in EditRoleModal:', err);
      }
    }
    if (isOpen) {
      loadData();
    }
  }, [isOpen, user?.id, user?.role, user?.managed_faculty_id]);

  const formatCanonicalIqdAsDisplay = (iqd: number) => {
    const baseCurrency = sysSettings?.base_currency || 'IQD';
    const iqdPerUsd = getIqdPerUsd(sysSettings?.exchange_rate);
    if (baseCurrency === 'USD') {
      const usd = iqdPerUsd > 0 ? roundUsd(iqd / iqdPerUsd) : 0;
      return `$${usd.toFixed(2)}`;
    }
    return `${Math.round(iqd).toLocaleString('en-US')} IQD`;
  };

  const fmtRate = (val: AcademicRate) => {
    const iqd = resolveCanonicalHourlyRateIqd(
      { academic_title: val.title },
      [val],
      sysSettings?.exchange_rate
    );
    return formatCanonicalIqdAsDisplay(iqd);
  };

  // Derive the currently selected title's canonical rate strictly from live academic_rates
  const matchedActiveRate = useMemo(() => {
    const clean = (academicTitle || '').trim().toLowerCase();
    if (!clean || clean === 'head of department') return null;
    const rateItems = rates.length > 0 ? rates : DEFAULT_ACADEMIC_RATES;
    return (
      rateItems.find(
        (r) => r.is_active !== false && r.title.trim().toLowerCase() === clean
      ) || null
    );
  }, [academicTitle, rates]);

  const selectedTitleRateIqd = useMemo(() => {
    if (!matchedActiveRate) return null;
    return resolveCanonicalHourlyRateIqd(
      { academic_title: matchedActiveRate.title },
      rates.length > 0 ? rates : DEFAULT_ACADEMIC_RATES,
      sysSettings?.exchange_rate
    );
  }, [matchedActiveRate, rates, sysSettings?.exchange_rate]);

  const [prevUserId, setPrevUserId] = useState<string | null>(null);
  if (user && user.id !== prevUserId) {
    setPrevUserId(user.id);
    const effectiveUserRoles = getEffectiveRoles(user);
    setSelectedRoles(effectiveUserRoles);
    setDeptLimitWarning(null);
    setSelectedFacultyId(user.managed_faculty_id || '');
    const matchingDeptByName =
      (user.department?.name && departments.find((d) => d.name === user.department?.name)?.id) ||
      (typeof (user as any).department === 'string' &&
        departments.find((d) => d.name === (user as any).department)?.id) ||
      (user.departments?.[0] && departments.find((d) => d.name === user.departments?.[0])?.id);

    const isAcademic = hasAnyRole(user, ['TEACHER', 'HOD', 'DEAN', 'VICE_DEAN', 'COORDINATOR']);
    const isUserHod = isHodUser(user);

    const initialDeptIds =
      isUserHod && user.managed_department_ids && user.managed_department_ids.length > 0
        ? user.managed_department_ids.slice(0, 2)
        : user.department_ids && user.department_ids.length > 0
        ? user.department_ids.slice(0, isUserHod ? 2 : 1)
        : user.department_id
        ? [user.department_id]
        : matchingDeptByName
        ? [matchingDeptByName]
        : isAcademic && departments[0]?.id
        ? [departments[0].id]
        : [];
    setSelectedDeptIds(initialDeptIds);
    const initialTitle =
      user.academic_title && user.academic_title.toLowerCase().trim() !== 'head of department'
        ? user.academic_title
        : '';
    setAcademicTitle(initialTitle);
    setMaxWeeklyHours(user.max_weekly_hours != null ? Number(user.max_weekly_hours) : 8.0);
    setImageError(false);
  }

  const handleRoleChange = (newVal: string) => {
    const nextRoles: UserRole[] =
      newVal === 'DEAN_HOD' ? ['DEAN', 'HOD'] : [newVal as UserRole];
    setSelectedRoles(nextRoles);
    setDeptLimitWarning(null);

    const nextHasDean = nextRoles.includes('DEAN');
    const nextHasHod = nextRoles.includes('HOD');

    if (nextHasDean && !selectedFacultyId && facultiesList.length > 0) {
      const matchingFaculty =
        facultiesList.find((f) => f.dean_user_id === user?.id || f.id === user?.managed_faculty_id) ||
        facultiesList[0];
      if (matchingFaculty) setSelectedFacultyId(matchingFaculty.id);
    }

    if (nextHasHod) {
      if (selectedDeptIds.length > 2) {
        setSelectedDeptIds(selectedDeptIds.slice(0, 2));
      } else if (selectedDeptIds.length === 0 && departments[0]?.id) {
        setSelectedDeptIds([departments[0].id]);
      }
    } else if (nextRoles.some((r) => ['TEACHER', 'DEAN', 'VICE_DEAN', 'COORDINATOR'].includes(r))) {
      if (selectedDeptIds.length > 1) {
        setSelectedDeptIds(selectedDeptIds.slice(0, 1));
      } else if (selectedDeptIds.length === 0 && departments[0]?.id) {
        setSelectedDeptIds([departments[0].id]);
      }
    }
  };

  const handleToggleDualSubRole = (subRole: 'DEAN' | 'HOD') => {
    setDeptLimitWarning(null);
    let nextRoles: UserRole[];
    if (selectedRoles.includes(subRole)) {
      const remaining = selectedRoles.filter((r) => r !== subRole);
      nextRoles = remaining.length > 0 ? remaining : [subRole === 'DEAN' ? 'HOD' : 'DEAN'];
    } else {
      const leadershipOnly = selectedRoles.filter((r) => r === 'DEAN' || r === 'HOD');
      nextRoles = Array.from(new Set([...leadershipOnly, subRole])) as UserRole[];
    }
    setSelectedRoles(nextRoles);

    if (nextRoles.includes('DEAN') && !selectedFacultyId && facultiesList.length > 0) {
      const matchingFaculty =
        facultiesList.find((f) => f.dean_user_id === user?.id || f.id === user?.managed_faculty_id) ||
        facultiesList[0];
      if (matchingFaculty) setSelectedFacultyId(matchingFaculty.id);
    }

    if (nextRoles.includes('HOD')) {
      if (selectedDeptIds.length > 2) {
        setSelectedDeptIds(selectedDeptIds.slice(0, 2));
      } else if (selectedDeptIds.length === 0 && departments[0]?.id) {
        setSelectedDeptIds([departments[0].id]);
      }
    } else if (nextRoles.includes('DEAN')) {
      if (selectedDeptIds.length > 1) {
        setSelectedDeptIds(selectedDeptIds.slice(0, 1));
      } else if (selectedDeptIds.length === 0 && departments[0]?.id) {
        setSelectedDeptIds([departments[0].id]);
      }
    }
  };

  const handleHodDeptsChange = (newIds: string[]) => {
    if (newIds.length > 2) {
      setDeptLimitWarning('Heads of Department can manage a maximum of 2 departments.');
      setSelectedDeptIds(newIds.slice(0, 2));
    } else {
      setDeptLimitWarning(null);
      setSelectedDeptIds(newIds);
    }
  };

  const handleSingleDeptChange = (deptId: string) => {
    setSelectedDeptIds(deptId ? [deptId] : []);
    setDeptLimitWarning(null);
  };

  // Filter & group departments for multi-select and single select
  const departmentGroups: CustomSelectGroup[] = useMemo(() => {
    const groupsMap: Record<string, CustomSelectOption[]> = {};
    departments.forEach((d) => {
      const faculty = d.faculty || 'Other Departments';
      if (!groupsMap[faculty]) groupsMap[faculty] = [];
      groupsMap[faculty].push({
        value: d.id,
        label: d.name + (d.code ? ` (${d.code})` : ''),
        badge: d.code || undefined,
      });
    });
    return Object.entries(groupsMap).map(([faculty, options]) => ({
      group: faculty,
      options,
    }));
  }, [departments]);

  const roleOptions: CustomSelectOption[] = [
    { value: 'TEACHER', label: 'Teacher (Lecturer / Lab)', description: 'View Assigned Hours & Payout Status (Read-Only)' },
    { value: 'DEAN', label: 'Dean', description: 'Faculty Level Leadership (Stage 1 Endorsement)' },
    { value: 'DEAN_HOD', label: 'Dean + Head of Department (Dual Role)', description: 'Faculty Dean + Acting HoD for 1 or 2 Departments' },
    { value: 'VICE_DEAN', label: 'Vice Dean', description: 'Faculty Level Vice Leadership (Single Department)' },
    { value: 'HOD', label: 'Head of Department (HoD)', description: 'Submit Hours for Department Faculty (1 or 2 Depts)' },
    { value: 'COORDINATOR', label: 'Academic Coordinator', description: 'Central Approval Authority (Accept/Reject)' },
    { value: 'IT_ADMIN', label: 'IT Support Admin', description: 'Sub-Admin & Technical Support' },
    { value: 'ACCOUNTANT', label: 'Payroll & Finance Officer', description: 'Coordinator-Approved Payouts & Cash Slips' },
  ];

  const academicTitleOptions: CustomSelectOption[] = useMemo(() => {
    const list: CustomSelectOption[] = [
      {
        value: '',
        label: '— Not Assigned (Non-Academic Staff) —',
      },
    ];

    const rateItems = rates.length > 0 ? rates : DEFAULT_ACADEMIC_RATES;

    rateItems
      .filter(
        (r) =>
          (r.is_active !== false || r.title === academicTitle) &&
          r.title.toLowerCase().trim() !== 'head of department'
      )
      .forEach((r) => {
        list.push({
          value: r.title,
          label: `${r.title} — ${fmtRate(r)}/hr${r.is_active === false ? ' (Deactivated)' : ''}`,
          badge: fmtRate(r),
        });
      });

    if (
      academicTitle &&
      academicTitle.toLowerCase().trim() !== 'head of department' &&
      !list.some((o) => o.value === academicTitle)
    ) {
      list.push({
        value: academicTitle,
        label: academicTitle,
      });
    }

    return list;
  }, [rates, academicTitle, sysSettings]);

  const currentDepartmentName = useMemo(() => {
    if (!user) return 'Central Administration';
    if (user.departments && user.departments.length > 1) {
      return user.departments.join(', ');
    }
    if (user.departments && user.departments.length === 1 && user.departments[0]) {
      return user.departments[0];
    }
    if (user.department?.name) {
      return user.department.name;
    }
    if (typeof (user as any).department === 'string' && (user as any).department.trim()) {
      return (user as any).department.trim();
    }
    if (user.department_id) {
      const d = departments.find((dept) => dept.id === user.department_id);
      if (d) return d.name;
    }
    if (user.role === 'IT_ADMIN') return 'Information Technology Services';
    if (user.role === 'ACCOUNTANT') return 'University Finance & Treasury';
    return 'Central Administration';
  }, [user, departments]);

  if (!isOpen || !user) return null;

  // Find existing HoDs in any of the selected departments
  const existingHodsInSelectedDepts = allUsers.filter(
    (u) =>
      isHodUser(u) &&
      u.id !== user.id &&
      selectedDeptIds.some(
        (deptId) =>
          u.department_id === deptId ||
          (u.managed_department_ids && u.managed_department_ids.includes(deptId)) ||
          (u.department_ids && u.department_ids.includes(deptId))
      )
  );

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const isAcademicRole = selectedRoles.some((r) =>
      ['HOD', 'TEACHER', 'COORDINATOR', 'DEAN', 'VICE_DEAN'].includes(r)
    );
    if (isAcademicRole && selectedDeptIds.length === 0) {
      return;
    }
    if (hasDeanRole && !selectedFacultyId) {
      return;
    }
    setSaving(true);
    try {
      const finalAcademicTitle =
        academicTitle && academicTitle.toLowerCase().trim() !== 'head of department'
          ? academicTitle
          : null;

      const iqdPerUsd = getIqdPerUsd(sysSettings?.exchange_rate);
      const calculatedRate =
        finalAcademicTitle && selectedTitleRateIqd !== null && iqdPerUsd > 0
          ? Number((selectedTitleRateIqd / iqdPerUsd).toFixed(6))
          : undefined;

      const primaryDeptId = selectedDeptIds[0] || null;
      const finalManagedIds = hasHodRole ? selectedDeptIds.slice(0, 2) : [];
      const finalDeptIds = hasHodRole ? finalManagedIds : (primaryDeptId ? [primaryDeptId] : []);
      const deptNames = finalDeptIds.map(
        (id) => departments.find((d) => d.id === id)?.name || id
      );

      await onSave(
        user.id,
        primarySelectedRole,
        isAcademicRole ? primaryDeptId : null,
        finalAcademicTitle,
        calculatedRate,
        isAcademicRole ? finalDeptIds : null,
        isAcademicRole ? deptNames : null,
        finalManagedIds,
        maxWeeklyHours,
        hasDeanRole ? selectedFacultyId || null : null,
        selectedRoles
      );
      onClose();
    } catch (err) {
      console.error('Failed to update role:', err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="space-y-0.5">
            <h2 className="font-headline text-base sm:text-lg font-bold text-[#0b1c30] leading-tight">
              Edit User Role &amp; Permissions
            </h2>
            <p className="text-[11px] text-slate-500 leading-tight">
              Update institutional authorization for{' '}
              <strong className="text-slate-800 font-semibold">{user.name}</strong> ({user.email})
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Container with Scrollable Body & Pinned Footer */}
        <form onSubmit={handleFormSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* 2. Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-4">
          {/* Current Access Card */}
          <div className="p-3.5 rounded-2xl bg-[#eff4ff] border border-blue-100 flex items-center justify-between">
            <div className="flex items-center gap-3">
              {user.avatar_url && !imageError ? (
                <img
                  src={user.avatar_url}
                  alt={user.name}
                  className="w-10 h-10 rounded-full object-cover ring-2 ring-white shadow-2xs shrink-0"
                  onError={() => setImageError(true)}
                />
              ) : (
                <div
                  className="w-10 h-10 rounded-full bg-[#dbeafe] text-[#0b1c30] border border-blue-200 flex items-center justify-center font-bold text-xs shadow-2xs tracking-tight shrink-0 select-none ring-2 ring-white"
                  title={user.name}
                >
                  {getInitials(user.name)}
                </div>
              )}
              <div className="flex flex-col">
                <span className="text-xs font-bold text-[#0b1c30]">{user.name}</span>
                <span className="text-[11px] text-slate-600">
                  Current: {formatRolesSummaryLabel(user)} • {currentDepartmentName}
                </span>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-[#ffdea8] text-[#271900] text-[11px] font-mono font-bold">
              {user.staff_id || 'UID #TIU-4119'}
            </span>
          </div>

          {/* Role Selection */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
              Select New System Role <span className="text-red-500">*</span>
            </label>
            <Select value={roleDropdownValue} onValueChange={handleRoleChange}>
              <SelectTrigger className="w-full min-h-[44px] h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 hover:border-slate-300 hover:bg-white focus:ring-2 focus:ring-[#721c3b]/30 focus:border-[#721c3b] focus:bg-white transition-all shadow-xs cursor-pointer">
                <SelectValue placeholder="Select a role...">
                  {roleOptions.find((r) => r.value === roleDropdownValue)?.label || roleDropdownValue}
                </SelectValue>
              </SelectTrigger>
              <SelectContent
                position="popper"
                side="bottom"
                sideOffset={4}
                className="z-[100] max-h-72 w-[var(--radix-select-trigger-width)] rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xl"
              >
                {roleOptions.map((opt) => (
                  <SelectItem
                    key={opt.value}
                    value={opt.value}
                    className="rounded-xl px-3 py-2.5 text-xs cursor-pointer focus:bg-[#540225]/10 data-[state=checked]:bg-[#540225]/10 my-0.5"
                  >
                    <div className="flex flex-col text-left">
                      <span className="font-semibold text-slate-900">{opt.label}</span>
                      {opt.description && (
                        <span className="text-[10px] text-slate-500 font-normal mt-0.5">
                          {opt.description}
                        </span>
                      )}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Dual Dean + HoD Assignment Toggle Panel */}
            {(hasDeanRole || hasHodRole) && (
              <div className="p-3 rounded-xl border border-purple-200/80 bg-gradient-to-r from-purple-50/70 to-amber-50/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-800">
                    Combine Faculty &amp; Department Leadership (Dual Role Support)
                  </span>
                  {isDualDeanHodSelected && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#540225] text-white">
                      Dual Dean + HoD Active
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-purple-200/80 cursor-pointer hover:border-purple-300 transition-colors">
                    <input
                      type="checkbox"
                      checked={hasDeanRole}
                      onChange={() => handleToggleDualSubRole('DEAN')}
                      className="rounded border-purple-300 text-purple-700 focus:ring-purple-500 cursor-pointer"
                    />
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-purple-900">Faculty Dean</span>
                      <span className="text-[10px] text-purple-700">Stage 1 Endorsement Queue</span>
                    </div>
                  </label>
                  <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-amber-200/80 cursor-pointer hover:border-amber-300 transition-colors">
                    <input
                      type="checkbox"
                      checked={hasHodRole}
                      onChange={() => handleToggleDualSubRole('HOD')}
                      className="rounded border-amber-300 text-amber-700 focus:ring-amber-500 cursor-pointer"
                    />
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-amber-900">Head of Department (HoD)</span>
                      <span className="text-[10px] text-amber-700">Submit Dept Claims (1-2 Depts)</span>
                    </div>
                  </label>
                </div>
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              {isDualDeanHodSelected
                ? 'Dual Dean + HoD: Leads a Faculty for Stage 1 endorsement while simultaneously serving as Acting HoD for 1 or 2 departments with smart approval routing.'
                : hasHodRole
                ? 'Head of Department: Primary submitter of extra hours for faculty in their managed department(s) (1 or 2 departments).'
                : primarySelectedRole === 'COORDINATOR'
                ? 'Academic Coordinator: Central university approval authority to accept or reject extra hours requests with an assigned academic home department.'
                : primarySelectedRole === 'ACCOUNTANT'
                ? 'Payroll & Finance Officer: Views coordinator-approved requests, generates cash slips, and settles payments.'
                : primarySelectedRole === 'IT_ADMIN'
                ? 'IT Support Admin: Technical support, structure management, and rates administration.'
                : hasDeanRole
                ? 'Dean: Executive faculty leader overseeing a Faculty and affiliated with a home teaching department.'
                : primarySelectedRole === 'VICE_DEAN'
                ? 'Vice Dean: Deputy faculty administrator affiliated with a single department (Teacher portal flow).'
                : 'Teacher: Lecturer / lab faculty affiliated with a single department (Read-only personal dashboard).'}
            </p>
          </div>

          {/* Department Selection directly after Select New System Role */}
          {/* HOD: Multi-Department Selector (Max 2 departments) */}
          {hasHodRole && (
            <div className="p-4 rounded-2xl border border-amber-300 bg-amber-50/80 space-y-3 transition-all">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#7c5800]" />
                    <label className="text-xs font-bold text-[#271900]">
                      Managed Academic Departments (Max 2) <span className="text-red-500">*</span>
                    </label>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      selectedDeptIds.length === 2
                        ? 'bg-amber-300 text-amber-950 border-amber-400'
                        : 'bg-amber-200/80 text-amber-900 border-amber-300'
                    }`}
                  >
                    {selectedDeptIds.length}/2 Departments Selected
                  </span>
                </div>
                <p className="text-[11px] leading-snug text-amber-900 font-medium">
                  Under university policy, an HoD can manage 1 or 2 departments. The primary department is set to the first selection for backward compatibility.
                </p>
              </div>

              {/* Multi-Select Component enforcing max 2 */}
              <CustomMultiSelect
                values={selectedDeptIds}
                onChange={handleHodDeptsChange}
                options={departmentGroups}
                variant="amber"
                placeholder="Select 1 or 2 departments..."
                searchPlaceholder="Filter departments..."
              />

              {deptLimitWarning && (
                <div className="flex items-center gap-2 text-[11px] text-amber-900 bg-amber-100/90 px-3 py-1.5 rounded-xl border border-amber-300 font-semibold animate-in fade-in">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>{deptLimitWarning}</span>
                </div>
              )}

              {selectedDeptIds.length === 0 && (
                <p className="text-[11px] text-red-600 font-semibold">
                  * At least one department must be assigned to an HoD.
                </p>
              )}

              {existingHodsInSelectedDepts.length > 0 && (
                <div className="flex items-start gap-2 text-[11px] text-amber-900 bg-white/90 p-2.5 rounded-xl border border-amber-200">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    Active HoD in selected jurisdiction:{' '}
                    <strong className="font-semibold text-slate-900">
                      {existingHodsInSelectedDepts.map((u) => u.name).join(', ')}
                    </strong>.
                    Assigning <strong className="font-semibold text-slate-900">{user.name}</strong> will configure shared or acting HoD sign-off capability for these units.
                  </div>
                </div>
              )}
            </div>
          )}

          {/* DEAN: Governing Faculty Jurisdiction Selector */}
          {hasDeanRole && (
            <div className="p-4 rounded-2xl border border-purple-200 bg-purple-50/70 space-y-3 transition-all">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <GraduationCap className="w-4 h-4 text-purple-700" />
                    <label className="text-xs font-bold text-purple-950">
                      Governing Faculty Jurisdiction <span className="text-red-500">*</span>
                    </label>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-200 text-purple-900 border border-purple-300">
                    Stage 1 Endorsement Authority
                  </span>
                </div>
                <p className="text-[11px] leading-snug text-purple-800 font-medium">
                  Select the Faculty this Dean leads. All extra hours claims from departments affiliated with this Faculty will route to this Dean for Stage 1 endorsement (unless auto-endorsed or self-submitted under dual Dean + HoD rules).
                </p>
              </div>

              <CustomSelect
                value={selectedFacultyId}
                onChange={(val) => setSelectedFacultyId(val)}
                options={facultiesList.map((f) => ({
                  value: f.id,
                  label: `${f.name}${f.code ? ` (${f.code})` : ''}`,
                  badge: f.code || undefined,
                }))}
                placeholder="Select governing faculty jurisdiction..."
                searchPlaceholder="Filter faculties..."
                placement="bottom"
              />

              {!selectedFacultyId && (
                <p className="text-[11px] text-red-600 font-semibold">
                  * A governing faculty jurisdiction must be selected for the Dean role.
                </p>
              )}
            </div>
          )}

          {/* TEACHER, COORDINATOR, DEAN (only when not dual HoD), VICE_DEAN: Single Department Dropdown */}
          {!hasHodRole &&
            selectedRoles.some((r) => ['TEACHER', 'COORDINATOR', 'DEAN', 'VICE_DEAN'].includes(r)) && (
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3 transition-all">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-600" />
                    <label className="text-xs font-bold text-slate-800">
                      {hasDeanRole
                        ? 'Assigned Teaching Department (Classes Taught)'
                        : 'Assigned Academic Department'}{' '}
                      <span className="text-red-500">*</span>
                    </label>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                    {primarySelectedRole === 'COORDINATOR'
                      ? 'Home Department'
                      : hasDeanRole
                      ? 'Teaching Affiliation'
                      : 'Single Department'}
                  </span>
                </div>
                <p className="text-[11px] leading-snug text-slate-500">
                  {primarySelectedRole === 'COORDINATOR'
                    ? 'The primary academic home department for this coordinator (e.g., for teaching affiliations and directory records).'
                    : hasDeanRole
                    ? 'The academic department where this Dean teaches courses and can have extra hours logged by the HoD.'
                    : 'The primary academic home department for this faculty member (affiliated with strictly one department).'}
                </p>
              </div>

              {/* Single Department Dropdown */}
              <CustomSelect
                value={selectedDeptIds[0] || ''}
                onChange={handleSingleDeptChange}
                options={departmentGroups}
                placeholder="Select assigned academic department..."
                searchPlaceholder="Filter departments..."
                placement="bottom"
              />

              {selectedDeptIds.length === 0 && (
                <p className="text-[11px] text-red-600 font-semibold">
                  * Please assign an academic department for this user.
                </p>
              )}
            </div>
          )}

          {/* Purely administrative system roles */}
          {!hasDeanRole &&
            !hasHodRole &&
            selectedRoles.some((r) => ['SUPER_ADMIN', 'IT_ADMIN', 'ACCOUNTANT'].includes(r)) && (
            <div className="p-3.5 rounded-2xl border border-slate-200/80 bg-slate-50/60 flex items-center justify-between text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-slate-400" />
                <span className="font-semibold text-slate-700">Default Assigned Department:</span>
                <span className="font-medium text-slate-600">
                  {primarySelectedRole === 'IT_ADMIN'
                    ? 'Information Technology Services'
                    : primarySelectedRole === 'ACCOUNTANT'
                    ? 'University Finance & Treasury'
                    : 'Central Administration'}
                </span>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-600">
                Institutional Unit
              </span>
            </div>
          )}

          {/* Independent Academic Title Dropdown of University Academic Ranks */}
          <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span>Official Academic Rank / Title</span>
              </label>
              {selectedTitleRateIqd !== null ? (
                <span className="text-xs font-bold text-slate-800 font-mono bg-white px-2.5 py-0.5 rounded-md border border-slate-200 shadow-2xs tabular-nums">
                  {formatCanonicalIqdAsDisplay(selectedTitleRateIqd)} / hr
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-md border border-slate-200">
                  Rate Not Set
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              Official faculty title from the university academic rank schedule (e.g. Professor, Assistant Professor, Lecturer). Distinct from administrative role (e.g. Head of Department).
            </p>
            <CustomSelect
              value={academicTitle}
              onChange={setAcademicTitle}
              options={academicTitleOptions}
              placeholder="Select Academic Title..."
              placement="bottom"
            />
          </div>

          {/* Max Weekly Extra Hours Cap Field */}
          <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span>Max Weekly Extra Hours Cap</span>
                <span className="text-red-500">*</span>
              </label>
              <span className="text-xs font-bold text-[#540225] font-mono bg-pink-50 px-2.5 py-0.5 rounded-md border border-pink-200">
                {Number(maxWeeklyHours || 0).toFixed(1)} hrs/wk
              </span>
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              Maximum authorized weekly extra hours limit for this faculty member. Requests submitted beyond this threshold will require HoD over-cap special justification and Coordinator review.
            </p>
            <div className="relative">
              <input
                type="number"
                step="0.5"
                min="0"
                max="60"
                value={maxWeeklyHours}
                onChange={(e) => setMaxWeeklyHours(parseFloat(e.target.value) || 0)}
                className="w-full h-11 px-3.5 pr-16 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#721c3b]/30 focus:border-[#721c3b] focus:bg-white transition-all font-mono"
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                hours/wk
              </span>
            </div>
          </div>

          </div>

          {/* 3. Pinned Bottom Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                (selectedRoles.some((r) =>
                  ['HOD', 'TEACHER', 'COORDINATOR', 'DEAN', 'VICE_DEAN'].includes(r)
                ) &&
                  selectedDeptIds.length === 0) ||
                (hasDeanRole && !selectedFacultyId)
              }
              className="px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-semibold shadow-sm hover:shadow transition-all cursor-pointer disabled:opacity-70 flex items-center gap-2"
            >
              {saving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
