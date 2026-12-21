'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { HodHeader } from '@/components/hod/HodHeader';
import { UserTable } from '@/components/admin/UserTable';
import { UniversityUser, Department, SystemSettings, PayrollSettings } from '@/types/database';
import { Building2, Layers, CheckCircle2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useSession } from '@/lib/context/SessionContext';
import { CurrencySettingsModal } from '@/components/payroll/CurrencySettingsModal';
import { CycleSettingsModal } from '@/components/payroll/CycleSettingsModal';
import { getPayrollSettings, updatePayrollSettings } from '@/lib/services/payrollSettingsService';
import { getSystemSettings, updateSystemSettings } from '@/lib/services/systemSettingsService';

export default function HodPage() {
  const session = useSession();

  const [managedDepartments, setManagedDepartments] = useState<Department[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('ALL');

  const [department, setDepartment] = useState<Department>({
    id: '',
    name: 'Academic Department',
    code: 'DEPT',
    faculty: 'Academic Faculty',
  });

  const [departmentFaculty, setDepartmentFaculty] = useState<UniversityUser[]>([]);
  const [allDepartments, setAllDepartments] = useState<Department[]>([]);

  // Modals state
  const [isCurrencyModalOpen, setIsCurrencyModalOpen] = useState(false);
  const [isCycleModalOpen, setIsCycleModalOpen] = useState(false);
  const [systemSettings, setSystemSettings] = useState<SystemSettings | null>(null);
  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings | null>(null);

  // Search & Notifications
  const [globalSearch, setGlobalSearch] = useState('');
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const showToast = (title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  useEffect(() => {
    getSystemSettings().then(setSystemSettings);
    getPayrollSettings().then(setPayrollSettings);
  }, []);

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

  // Data Loading
  useEffect(() => {
    let ignore = false;
    const supabase = createClient();
    async function initialFetch() {
      try {
        // 1. Resolve current active HOD email from session/cookie/localStorage
        let activeEmail = session.user?.email || '';
        if (!activeEmail && typeof window !== 'undefined') {
          const simMatch = document.cookie.match(/tius_simulated_user=([^;]+)/);
          if (simMatch) {
            try {
              const decoded = simMatch[1].includes('%') ? decodeURIComponent(simMatch[1]) : simMatch[1];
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
                  const decoded = cookieMatch[1].includes('%') ? decodeURIComponent(cookieMatch[1]) : cookieMatch[1];
                  const parsed = JSON.parse(decoded);
                  if (parsed?.email) activeEmail = parsed.email;
                } catch {}
              }
            }
          }
        }

        console.log('[HOD Page] Initializing HOD portal for email:', activeEmail);

        // 2. Fetch all departments for mapping
        const { data: deptRows } = await supabase.from('departments').select('*').order('name');
        const allDeptsList = (deptRows || []) as Department[];
        if (!ignore) setAllDepartments(allDeptsList);

        // 3. Fetch HOD user profile from Supabase
        let hodQuery = supabase.from('users').select('*, department:departments(*)');
        if (activeEmail) {
          hodQuery = hodQuery.ilike('email', activeEmail);
        } else {
          hodQuery = hodQuery.or('role.eq.HOD,roles.cs.{HOD}').limit(1);
        }
        const { data: hodData, error: profileErr } = await hodQuery;
        const hodProfile = Array.isArray(hodData) ? hodData[0] : hodData;

        let targetDeptIds: string[] = [];

        if (profileErr) {
          console.error('[HOD Page] Error fetching HOD profile:', profileErr);
        } else if (hodProfile) {
          const deptIdSet = new Set<string>();
          if (hodProfile.managed_department_ids && Array.isArray(hodProfile.managed_department_ids)) {
            hodProfile.managed_department_ids.filter(Boolean).forEach((id: string) => deptIdSet.add(id));
          }
          if (hodProfile.id) {
            const { data: dhRows } = await supabase
              .from('department_heads')
              .select('department_id')
              .eq('user_id', hodProfile.id);
            if (dhRows && dhRows.length > 0) {
              dhRows.forEach((d: { department_id: string }) => d.department_id && deptIdSet.add(d.department_id));
            }
          }
          if (deptIdSet.size === 0 && hodProfile.department_ids && Array.isArray(hodProfile.department_ids)) {
            hodProfile.department_ids.filter(Boolean).forEach((id: string) => deptIdSet.add(id));
          }
          if (deptIdSet.size === 0 && hodProfile.department_id) {
            deptIdSet.add(hodProfile.department_id);
          }

          targetDeptIds = Array.from(deptIdSet);

          // Map to full Department objects
          const resolvedDepts = allDeptsList.filter((d) => targetDeptIds.includes(d.id));
          if (!ignore) {
            setManagedDepartments(resolvedDepts);
            if (resolvedDepts.length === 1) {
              setSelectedDeptId(resolvedDepts[0].id);
              setDepartment(resolvedDepts[0]);
            } else if (resolvedDepts.length > 1) {
              setSelectedDeptId('ALL');
              setDepartment({
                id: 'MULTI',
                name: resolvedDepts.map((d) => d.name).join(' • '),
                code: 'MULTI',
                faculty: 'Academic Faculties',
              });
            } else if (hodProfile.department) {
              setDepartment(hodProfile.department as Department);
            }
          }
        }

        // 4. Fetch scoped department faculty for the Directory
        let facultyQuery = supabase
          .from('users')
          .select('*, department:departments(*)')
          .in('role', ['TEACHER', 'COORDINATOR', 'DEAN', 'VICE_DEAN', 'HOD'])
          .eq('is_active', true);

        if (targetDeptIds.length > 0) {
          facultyQuery = facultyQuery.in('department_id', targetDeptIds);
        }

        const { data: facultyData } = await facultyQuery.order('name', { ascending: true });
        if (facultyData && !ignore) {
          setDepartmentFaculty(facultyData as UniversityUser[]);
        }
      } catch (err) {
        console.error('[HOD Page] Exception fetching department data:', err);
      }
    }

    initialFetch();

    return () => {
      ignore = true;
    };
  }, [session.user?.id, session.user?.email]);

  // Filter scoped data based on selected department tab
  const activeDepartmentObj = useMemo(() => {
    if (selectedDeptId === 'ALL') return department;
    return managedDepartments.find((d) => d.id === selectedDeptId) || department;
  }, [selectedDeptId, managedDepartments, department]);

  const scopedFaculty = useMemo(() => {
    if (selectedDeptId === 'ALL') return departmentFaculty;
    return departmentFaculty.filter((f) => f.department_id === selectedDeptId);
  }, [departmentFaculty, selectedDeptId]);

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      {/* Persistent Sidebar with Department (HoD) highlighted in burgundy */}
      <Sidebar
        activeItem="hod"
        activeRole={session.user?.role || session.role || 'HOD'}
        onOpenCurrencySettings={canViewCurrency ? () => setIsCurrencyModalOpen(true) : undefined}
        onOpenCycleSettings={canManageCycles ? () => setIsCycleModalOpen(true) : undefined}
      />

      {/* Main Content Area Offset by Sidebar */}
      <div className="portal-content-offset">
        {/* Global Header */}
        <Header
          breadcrumbCategory="TIU Academic Portal"
          breadcrumbPage="Department Overview"
          searchPlaceholder="⌘K Search faculty, courses, requests..."
          activeViewLabel={session.activeViewLabel || 'Head of Department'}
          searchQuery={globalSearch}
          onSearchChange={setGlobalSearch}
          customPermissions={userPerms}
        />

        {/* Page Main Content */}
        <main className={`w-full ${session.isSimulating ? 'pt-32' : 'pt-24 sm:pt-28'} pb-20 px-3 sm:px-6 lg:px-8`}>
          <div className="max-w-7xl mx-auto space-y-5 pt-2">
            {/* Top Header Banner */}
            <HodHeader
              department={activeDepartmentObj}
              title="Department Faculty Hub"
              subtitle={
                <>
                  Academic staff directory, contract types, and weekly extra-hours caps for{' '}
                  <strong className="text-slate-800">{activeDepartmentObj.name}</strong>.
                </>
              }
              onOpenCycleSettings={canManageCycles ? () => setIsCycleModalOpen(true) : undefined}
              isCycleLocked={Boolean(payrollSettings?.is_locked)}
            />

            {/* Multi-Department Switcher (Rendered if HoD oversees > 1 department) */}
            {managedDepartments.length > 1 && (
              <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#540225]" />
                    <span className="text-xs font-bold text-slate-800">
                      Active Department Filter:
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-full">
                    HoD Multi-Department Jurisdiction ({managedDepartments.length} Departments)
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSelectedDeptId('ALL')}
                    className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                      selectedDeptId === 'ALL'
                        ? 'bg-[#540225] text-white shadow-xs'
                        : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/80'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>All Departments ({departmentFaculty.length})</span>
                  </button>

                  {managedDepartments.map((dept) => {
                    const deptCount = departmentFaculty.filter(
                      (f) => f.department_id === dept.id
                    ).length;

                    return (
                      <button
                        key={dept.id}
                        type="button"
                        onClick={() => setSelectedDeptId(dept.id)}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                          selectedDeptId === dept.id
                            ? 'bg-[#540225] text-white shadow-xs'
                            : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/80'
                        }`}
                      >
                        <Building2 className="w-3.5 h-3.5" />
                        <span>{dept.name} ({deptCount})</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Department Faculty Directory */}
            <UserTable
              users={scopedFaculty}
              departments={allDepartments}
              isReadOnly={true}
              mode="hod"
              title={`Faculty Directory — ${activeDepartmentObj.name}`}
            />
          </div>
        </main>
      </div>

      {/* Currency Settings Modal */}
      {canViewCurrency && systemSettings && (
        <CurrencySettingsModal
          isOpen={isCurrencyModalOpen}
          onClose={() => setIsCurrencyModalOpen(false)}
          exchangeRate={systemSettings.exchange_rate}
          financeCanEditExchange={canEditCurrency}
          onSave={async (newRate) => {
            await updateSystemSettings({ exchange_rate: newRate });
            setSystemSettings((prev) => (prev ? { ...prev, exchange_rate: newRate } : null));
            showToast('Currency Updated', `Exchange rate saved: $1 = ${newRate.toLocaleString()} IQD`);
          }}
        />
      )}

      {/* Cycle Settings Modal */}
      {canManageCycles && payrollSettings && (
        <CycleSettingsModal
          isOpen={isCycleModalOpen}
          onClose={() => setIsCycleModalOpen(false)}
          settings={payrollSettings}
          onSave={handleSaveCycleSettings}
        />
      )}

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
