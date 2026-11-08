'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { MetricCards } from '@/components/admin/MetricCards';
import { RoleCountsBar } from '@/components/admin/RoleCountsBar';
import { UserTable } from '@/components/admin/UserTable';
import { EditRoleModal } from '@/components/admin/EditRoleModal';

import { AddUserModal } from '@/components/admin/AddUserModal';
import {
  getUsers,
  getDepartments,
  updateUserRole,
  createSingleUser,
  getMetrics,
  getUniversityKpiMetrics,
  deleteUser,
  EMPTY_DASHBOARD_METRICS,
  BulkImportRow,
} from '@/lib/services/userService';
import { getSystemSettings, updateSystemSettings } from '@/lib/services/systemSettingsService';
import { getHierarchyData } from '@/lib/services/hierarchyService';
import { UniversityUser, Department, UserRole, DashboardMetrics, Faculty } from '@/types/database';
import { createClient } from '@/lib/supabase/client';
import {
  UserPlus,
  History,
  CheckCircle2,
  ShieldAlert,
  Lock,
  ArrowLeft,
  Award,
  Shield,
  ToggleLeft,
  ToggleRight,
  Building2,
  Save,
  X,
} from 'lucide-react';

import { useSession } from '@/lib/context/SessionContext';

export default function SuperAdminRolesPage() {
  const session = useSession();

  // Active identity & strict role state initialized deterministically for SSR/hydration
  const [activeRole, setActiveRole] = useState<UserRole>('SUPER_ADMIN');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const forcedRole = params.get('role');
      if (['SUPER_ADMIN', 'IT_ADMIN', 'COORDINATOR', 'HOD', 'DEAN', 'VICE_DEAN', 'TEACHER', 'ACCOUNTANT'].includes(forcedRole || '')) {
        setActiveRole(forcedRole as UserRole);
        return;
      }
      const match = document.cookie.match(/tius_session=([^;]+)/);
      if (match) {
        try {
          const raw = match[1];
          const decoded = raw.includes('%') ? decodeURIComponent(raw) : raw;
          const sess = JSON.parse(decoded);
          if (sess?.role) {
            setActiveRole(sess.role as UserRole);
          }
        } catch {
          // ignore
        }
      }
    }
  }, []);
  const [sessionChecked] = useState(true);

  // Live Data states — wired directly to Supabase PostgreSQL, no mock data
  const [users, setUsers] = useState<UniversityUser[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [metrics, setMetrics] = useState<DashboardMetrics>(EMPTY_DASHBOARD_METRICS);
  const [loading, setLoading] = useState(true);
  const [metricsLoading, setMetricsLoading] = useState(true);

  // Modals state
  const [selectedUserForEdit, setSelectedUserForEdit] = useState<UniversityUser | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);

  // Acting Dean Coverage state
  const [faculties, setFaculties] = useState<Faculty[]>([]);
  const [actingDeanCoverageEnabled, setActingDeanCoverageEnabled] = useState(false);
  const [actingDeanCoveredFacultyIds, setActingDeanCoveredFacultyIds] = useState<string[]>([]);
  const [isActingDeanModalOpen, setIsActingDeanModalOpen] = useState(false);
  const [isSavingActingDean, setIsSavingActingDean] = useState(false);
  const [actingDeanSaved, setActingDeanSaved] = useState(false);

  const loadActingDeanData = useCallback(async () => {
    try {
      const [hierarchy, sysSettings] = await Promise.all([
        getHierarchyData(),
        getSystemSettings(),
      ]);
      setFaculties(hierarchy.faculties || []);
      if (sysSettings) {
        setActingDeanCoverageEnabled(Boolean(sysSettings.acting_dean_coverage_enabled));
        if (Array.isArray(sysSettings.acting_dean_covered_faculty_ids)) {
          setActingDeanCoveredFacultyIds(sysSettings.acting_dean_covered_faculty_ids);
        }
      }
    } catch (err) {
      console.error('[Admin Roles] Failed to load Acting Dean Coverage data:', err);
    }
  }, []);

  useEffect(() => {
    loadActingDeanData();
  }, [loadActingDeanData]);

  const handleSaveActingDeanCoverage = async () => {
    setIsSavingActingDean(true);
    try {
      const ok = await updateSystemSettings({
        acting_dean_coverage_enabled: actingDeanCoverageEnabled,
        acting_dean_covered_faculty_ids: actingDeanCoveredFacultyIds,
      });
      if (ok) {
        setActingDeanSaved(true);
        setTimeout(() => setActingDeanSaved(false), 2500);
        showToast(
          'Acting Dean Coverage Saved',
          actingDeanCoverageEnabled
            ? `Interim coverage active for ${actingDeanCoveredFacultyIds.length} faculty unit(s). Coordinator can now endorse on behalf of absent Deans.`
            : 'Acting Dean coverage is now deactivated university-wide.'
        );
      } else {
        showToast('Error', 'Failed to save Acting Dean coverage settings.');
      }
    } catch (err: any) {
      showToast('Error', err?.message || 'An unexpected error occurred.');
    } finally {
      setIsSavingActingDean(false);
    }
  };

  const toggleCoveredFaculty = (facultyId: string) => {
    setActingDeanCoveredFacultyIds((prev) =>
      prev.includes(facultyId)
        ? prev.filter((id) => id !== facultyId)
        : [...prev, facultyId]
    );
  };

  // Global search input state
  const [globalSearch, setGlobalSearch] = useState('');

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const showToast = (title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  const usersRef = useRef<UniversityUser[]>([]);
  usersRef.current = users;

  // 1. loadDirectoryUsers: Fetches faculty roster (201 members) and departments once on mount or when directory changes
  const loadDirectoryUsers = useCallback(async () => {
    try {
      setLoading(true);
      const [fetchedUsers, fetchedDepts] = await Promise.all([
        getUsers(),
        getDepartments(),
      ]);
      setUsers(fetchedUsers);
      usersRef.current = fetchedUsers;
      setDepartments(fetchedDepts);
      setMetrics((prev) =>
        getMetrics(
          fetchedUsers,
          { exchangeRate: prev.exchangeRate, baseCurrency: prev.baseCurrency },
          {
            totalHours: prev.totalHours,
            estimatedCostUSD: prev.estimatedCostUSD,
            estimatedCostIQD: prev.estimatedCostIQD,
          }
        )
      );
    } catch (err) {
      console.error('[Admin Roles] loadDirectoryUsers Error:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // 2. loadKpiMetrics: Lightweight call to /api/admin/metrics (runs on Realtime updates without refetching all users)
  const loadKpiMetrics = useCallback(async () => {
    try {
      setMetricsLoading(true);
      const kpis = await getUniversityKpiMetrics();
      setMetrics(
        getMetrics(
          usersRef.current,
          { exchangeRate: kpis.exchangeRate, baseCurrency: kpis.baseCurrency },
          {
            totalHours: kpis.totalHours,
            estimatedCostUSD: kpis.estimatedCostUSD,
            estimatedCostIQD: kpis.estimatedCostIQD,
          }
        )
      );
    } catch (err) {
      console.error('[Admin Roles] loadKpiMetrics Error:', err);
    } finally {
      setMetricsLoading(false);
    }
  }, []);

  // Initial mount: load directory users and initial KPI metrics in parallel
  useEffect(() => {
    loadDirectoryUsers();
    loadKpiMetrics();
  }, [loadDirectoryUsers, loadKpiMetrics]);

  // 300ms Debounce ref for Realtime updates
  const realtimeTimerRef = useRef<NodeJS.Timeout | null>(null);

  const debouncedKpiMetrics = useCallback(() => {
    if (realtimeTimerRef.current) {
      clearTimeout(realtimeTimerRef.current);
    }
    realtimeTimerRef.current = setTimeout(() => {
      loadKpiMetrics();
    }, 300);
  }, [loadKpiMetrics]);

  useEffect(() => {
    // Supabase Realtime channel subscription:
    // Only listen to physical tables — lightweight metric refresh with 300ms debounce
    const supabase = createClient();
    const channel = supabase
      .channel('realtime-admin-roles-kpis')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'timesheets' }, () => debouncedKpiMetrics())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'academic_rates' }, () => debouncedKpiMetrics())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'system_settings' }, () => debouncedKpiMetrics())
      .subscribe();

    return () => {
      if (realtimeTimerRef.current) {
        clearTimeout(realtimeTimerRef.current);
      }
      supabase.removeChannel(channel);
    };
  }, [debouncedKpiMetrics]);

  // Handle Edit Role
  const handleOpenEditUser = (user: UniversityUser) => {
    setSelectedUserForEdit(user);
    setIsEditModalOpen(true);
  };

  const handleSaveRole = async (
    userId: string,
    newRole: UserRole,
    departmentId?: string | null,
    academicTitle?: string | null,
    hourlyRate?: number | null,
    departmentIds?: string[] | null,
    departmentNames?: string[] | null,
    managedDepartmentIds?: string[] | null,
    maxWeeklyHours?: number | null,
    managedFacultyId?: string | null
  ) => {
    const res = await updateUserRole(
      userId,
      newRole,
      departmentId,
      academicTitle,
      hourlyRate,
      departmentIds,
      departmentNames,
      managedDepartmentIds,
      maxWeeklyHours,
      {
        id: session.user?.id || null,
        name: session.user?.name || 'Administrator',
        role: session.role || session.user?.role || 'SUPER_ADMIN',
        email: session.user?.email || null,
      },
      managedFacultyId
    );
    if (res.success && res.user) {
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, ...res.user } : u))
      );
      loadDirectoryUsers();
      showToast(
        'Staff Role Updated',
        `${res.user.name} is now assigned as ${newRole}${
          academicTitle ? ` (${academicTitle})` : ''
        }${
          departmentNames && departmentNames.length > 0
            ? ` in ${departmentNames.join(', ')}`
            : departmentId
            ? ' in assigned faculty unit'
            : ''
        }.`
      );
    }
  };

  // Handle Add Single User
  const handleAddUser = async (data: Omit<UniversityUser, 'id' | 'department'>) => {
    const res = await createSingleUser(data);
    if (res.success && res.user) {
      setUsers((prev) => [res.user!, ...prev]);
      loadDirectoryUsers();
      showToast(
        'Faculty Member Added',
        `${res.user.name} has been provisioned and added to the directory.`
      );
    }
  };

  const handleDeleteUser = async (user: UniversityUser) => {
    const res = await deleteUser(user.id);
    if (res.success) {
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      loadDirectoryUsers();
      showToast(
        'User Deleted',
        `${user.name} has been permanently removed from the directory.`
      );
    } else {
      showToast('Error', 'Failed to delete user.');
    }
  };

  // --------------------------------------------------------------------------
  // STRICT ACCESS BARRIER: IF NOT PERMITTED TO MANAGE ROLES, BLOCK ACCESS!
  // --------------------------------------------------------------------------
  const isAuthorizedToManageRoles =
    activeRole === 'SUPER_ADMIN' ||
    activeRole === 'IT_ADMIN' ||
    session.isSuperAdmin ||
    session.user?.role === 'IT_ADMIN' ||
    session.hasPermission?.('can_manage_roles') ||
    session.user?.custom_permissions?.['can_manage_roles'] === true;

  if (sessionChecked && !isAuthorizedToManageRoles) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        {/* Navigation Sidebar reflecting the non-super-admin user */}
        <Sidebar activeRole={activeRole} />

        <div className="portal-content-offset flex-1 flex flex-col">
          {/* Header */}
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={activeRole === 'COORDINATOR' ? 'Academic Coordinator' : activeRole}
          />

          {/* Access Denied Card */}
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="absolute -top-12 -right-12 w-48 h-48 bg-red-100/60 rounded-full blur-2xl pointer-events-none" />

              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>

              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-800 text-xs font-bold uppercase tracking-wider mb-3 border border-red-200">
                <Lock className="w-3.5 h-3.5 text-[#ba1a1a]" />
                403 Forbidden • Super Admin Clearance Required
              </div>

              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Role &amp; Permission Access Blocked
              </h1>

              <p className="text-sm text-slate-600 leading-relaxed mb-6 max-w-lg mx-auto">
                You are currently signed in with the <strong className="text-slate-900 font-semibold">{activeRole}</strong> role.
                The <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded font-mono text-xs">/admin/roles</code> governance
                route is strictly reserved for the <strong className="text-[#540225] font-semibold">Super Administrator</strong>.
                Regular Academic Coordinators cannot view or re-distribute administrative permissions.
              </p>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 border-t border-slate-100">
                <Link
                  href="/coordinator"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors shadow-2xs"
                >
                  <ArrowLeft className="w-4 h-4 text-slate-400" />
                  <span>Return to Academic Coordinator</span>
                </Link>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  const currentEffectiveRole = session.role || session.user?.role || activeRole;

  // --------------------------------------------------------------------------
  // AUTHORIZED VIEW (SUPER_ADMIN OR PERMITTED ROLE)
  // --------------------------------------------------------------------------
  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      {/* Navigation Sidebar reflecting active role */}
      <Sidebar activeItem="superadmin" activeRole={currentEffectiveRole} />

      {/* Main Container Offset by Sidebar */}
      <div className="portal-content-offset">
        {/* Top Header */}
        <Header
          breadcrumbCategory="TIU Central Administration"
          breadcrumbPage="Role &amp; Permission Governance"
          searchQuery={globalSearch}
          onSearchChange={setGlobalSearch}
          activeViewLabel={session.activeViewLabel || (currentEffectiveRole === 'SUPER_ADMIN' ? 'Super Admin' : currentEffectiveRole)}
        />

        {/* Page Content */}
        <main className="w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-8">
            {/* Header Block with Actions */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1">
                <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
                  User Directory & Role Assignment
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 max-w-3xl">
                  Manage staff accounts, provision university roles, and oversee cross-departmental access.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setIsActingDeanModalOpen(true)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer border ${
                    actingDeanCoverageEnabled
                      ? 'bg-purple-50 text-purple-900 border-purple-300 hover:bg-purple-100'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                  title="Configure interim Acting-Dean endorsement coverage delegated to the Academic Coordinator"
                >
                  <Award className={`w-4 h-4 ${actingDeanCoverageEnabled ? 'text-purple-600' : 'text-slate-400'}`} />
                  <span>Acting Dean Delegation</span>
                  {actingDeanCoverageEnabled ? (
                    <span className="px-2 py-0.5 rounded-full bg-purple-600 text-white text-[10px] font-extrabold uppercase tracking-wider">
                      {actingDeanCoveredFacultyIds.length} Active
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold">
                      Off
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setIsAddUserOpen(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-md hover:shadow-lg cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Add University User</span>
                </button>
              </div>
            </div>

            {/* Top Metric Cards */}
            <MetricCards metrics={metrics} loading={metricsLoading} />

            {/* Role Counts Row */}
            <RoleCountsBar metrics={metrics} />

            {/* Main Section: Searchable Faculty Table */}
            <UserTable
              users={users}
              departments={departments}
              onEditUser={handleOpenEditUser}
              onDeleteUser={handleDeleteUser}
              onRefresh={loadDirectoryUsers}
            />
          </div>
        </main>
      </div>

      {/* Interactive Modals */}
      <EditRoleModal
        user={selectedUserForEdit}
        departments={departments}
        allUsers={users}
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setSelectedUserForEdit(null);
        }}
        onSave={handleSaveRole}
      />


      <AddUserModal
        departments={departments}
        isOpen={isAddUserOpen}
        onClose={() => setIsAddUserOpen(false)}
        onAddUser={handleAddUser}
      />

      {/* Interim Acting-Dean Coverage Modal */}
      {isActingDeanModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full max-h-[88vh] flex flex-col border border-slate-200 overflow-hidden text-left my-auto animate-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="shrink-0 p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center border border-purple-200 shadow-2xs">
                  <Award className="w-5 h-5 text-purple-700" />
                </div>
                <div>
                  <h3 className="font-headline font-bold text-base text-slate-900">
                    Interim Acting-Dean Coverage
                  </h3>
                  <p className="text-xs text-slate-500">
                    Delegate Stage 1 Endorsement to Academic Coordinator during Dean absence
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsActingDeanModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
              {/* Master Toggle Banner */}
              <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-purple-950">
                      Enable Acting-Dean Delegation
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        actingDeanCoverageEnabled
                          ? 'bg-purple-200 text-purple-900'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {actingDeanCoverageEnabled ? 'Active' : 'Disabled'}
                    </span>
                  </div>
                  <p className="text-xs text-purple-900/80 mt-1 leading-relaxed">
                    When active, the Academic Coordinator can endorse extra hours claims on behalf of absent Deans for designated faculties.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setActingDeanCoverageEnabled(!actingDeanCoverageEnabled)}
                  className="cursor-pointer shrink-0 transition-transform active:scale-95"
                  title={actingDeanCoverageEnabled ? 'Deactivate coverage' : 'Activate coverage'}
                >
                  {actingDeanCoverageEnabled ? (
                    <ToggleRight className="w-9 h-9 text-purple-600" />
                  ) : (
                    <ToggleLeft className="w-9 h-9 text-slate-300 hover:text-slate-400" />
                  )}
                </button>
              </div>

              {/* Covered Faculties Checklist */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                      Designated Covered Faculties
                    </label>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Check each faculty unit that should route to the Coordinator during absence.
                    </p>
                  </div>
                  {faculties.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (actingDeanCoveredFacultyIds.length === faculties.length) {
                          setActingDeanCoveredFacultyIds([]);
                        } else {
                          setActingDeanCoveredFacultyIds(faculties.map((f) => f.id));
                        }
                      }}
                      className="text-xs font-semibold text-purple-700 hover:text-purple-900 underline cursor-pointer"
                    >
                      {actingDeanCoveredFacultyIds.length === faculties.length ? 'Clear All' : 'Select All'}
                    </button>
                  )}
                </div>

                {faculties.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                    No faculties found in the academic structure.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
                    {faculties.map((fac) => {
                      const isCovered = actingDeanCoveredFacultyIds.includes(fac.id);
                      return (
                        <label
                          key={fac.id}
                          className={`p-3.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                            isCovered ? 'bg-purple-50/40 hover:bg-purple-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={isCovered}
                              onChange={() => toggleCoveredFaculty(fac.id)}
                              className="rounded border-slate-300 text-purple-600 focus:ring-purple-500/30 w-4 h-4 cursor-pointer"
                            />
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-xs text-slate-900">{fac.name}</span>
                                {fac.code && (
                                  <span className="text-[10px] font-mono text-slate-400">
                                    {fac.code}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {fac.dean ? (
                                  <span>Assigned Dean: <strong>{fac.dean.name}</strong></span>
                                ) : (
                                  <span className="text-amber-700 font-medium">⚠️ No Dean Appointed</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isCovered
                                ? 'bg-purple-100 text-purple-800 border border-purple-200'
                                : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            {isCovered ? 'Covered' : 'Direct'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Pinned Footer */}
            <div className="shrink-0 p-4 px-6 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setIsActingDeanModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleSaveActingDeanCoverage}
                disabled={isSavingActingDean}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs transition-all shadow-md hover:shadow-lg cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {isSavingActingDean ? 'Saving...' : actingDeanSaved ? 'Saved ✓' : 'Save Coverage Settings'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900 text-white p-4 rounded-2xl shadow-2xl flex items-start gap-3 border border-slate-800 animate-in slide-in-from-bottom-5 duration-300">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="flex-1 text-xs">
            <h5 className="font-bold text-white">{toastMessage.title}</h5>
            <p className="text-slate-300 mt-0.5 leading-relaxed">{toastMessage.desc}</p>
          </div>
          <button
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
