'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { TeacherHero } from '@/components/teacher/TeacherHero';
import { TeacherMetricCards } from '@/components/teacher/TeacherMetricCards';
import { TeacherActivityDistribution } from '@/components/teacher/TeacherActivityDistribution';
import { TeacherLogsTable } from '@/components/teacher/TeacherLogsTable';
import { MonthlySlipModal } from '@/components/teacher/MonthlySlipModal';
import { CurrencySettingsModal } from '@/components/payroll/CurrencySettingsModal';
import { CycleSettingsModal } from '@/components/payroll/CycleSettingsModal';
import { CustomSelectOption } from '@/components/ui/CustomSelect';
import { getTeacherPortalData } from '@/lib/services/userService';
import { getSystemSettings, updateSystemSettings } from '@/lib/services/systemSettingsService';
import {
  TeacherPortalData,
  EMPTY_TEACHER_PORTAL_DATA,
  SystemSettings,
  PayrollSettings,
} from '@/types/database';
import { getPayrollSettings, updatePayrollSettings } from '@/lib/services/payrollSettingsService';
import {
  getActiveTIUPayrollCycle,
  formatPayrollCycleKey,
  parsePayrollCycleKey,
  getPayrollCycleKeyForDate,
} from '@/lib/utils';
import { CheckCircle2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import { useSession } from '@/lib/context/SessionContext';

export default function TeacherPortalPage() {
  const router = useRouter();
  const session = useSession();
  const [data, setData] = useState<TeacherPortalData>(EMPTY_TEACHER_PORTAL_DATA);
  const [systemSettings, setSystemSettings] = useState<SystemSettings | null>(null);
  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings | null>(null);
  const [isSlipModalOpen, setIsSlipModalOpen] = useState(false);
  const [isCurrencyModalOpen, setIsCurrencyModalOpen] = useState(false);
  const [isCycleModalOpen, setIsCycleModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const activeTIUCycle = useMemo(() => getActiveTIUPayrollCycle(), []);
  const defaultActiveCycleKey = useMemo(
    () => formatPayrollCycleKey(activeTIUCycle.startDate, activeTIUCycle.endDate),
    [activeTIUCycle]
  );
  const [selectedCycleId, setSelectedCycleId] = useState<string>(() => {
    const c = getActiveTIUPayrollCycle();
    return formatPayrollCycleKey(c.startDate, c.endDate);
  });

  const showToast = (title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  // Critical architectural rule: Super Admin must NOT be viewing teacher read-only timesheet (unless simulating)
  useEffect(() => {
    if (
      !session.isSimulating &&
      !session.user?.isSimulation &&
      (session.isSuperAdmin || session.role === 'SUPER_ADMIN')
    ) {
      router.replace('/admin/roles');
    }
  }, [session.isSuperAdmin, session.role, session.isSimulating, session.user?.isSimulation, router]);

  const loadData = useCallback(async () => {
    try {
      let activeIdentifier = session.user?.id || session.user?.email || '';
      if (!activeIdentifier && typeof window !== 'undefined') {
        const simMatch = document.cookie.match(/tius_simulated_user=([^;]+)/);
        if (simMatch) {
          try {
            const decoded = simMatch[1].includes('%') ? decodeURIComponent(simMatch[1]) : simMatch[1];
            const parsed = JSON.parse(decoded);
            if (parsed?.id) activeIdentifier = parsed.id;
            else if (parsed?.email) activeIdentifier = parsed.email;
          } catch {}
        }
        if (!activeIdentifier) {
          const storedEmail = localStorage.getItem('tius_session_email');
          if (storedEmail) {
            activeIdentifier = storedEmail;
          } else {
            const cookieMatch = document.cookie.match(/tius_session=([^;]+)/);
            if (cookieMatch) {
              try {
                const decoded = cookieMatch[1].includes('%') ? decodeURIComponent(cookieMatch[1]) : cookieMatch[1];
                const parsed = JSON.parse(decoded);
                if (parsed?.id) activeIdentifier = parsed.id;
                else if (parsed?.email) activeIdentifier = parsed.email;
              } catch {}
            }
          }
        }
      }
      const [portalData, sysSettings, paySettings] = await Promise.all([
        getTeacherPortalData(activeIdentifier || 'teacher@tiu.edu.iq'),
        getSystemSettings(),
        getPayrollSettings(),
      ]);
      setData(portalData);
      setSystemSettings(sysSettings);
      setPayrollSettings(paySettings);
    } catch (err) {
      console.error('Error loading teacher portal data:', err);
    }
  }, [session.user?.id, session.user?.email]);

  useEffect(() => {
    loadData();

    const supabase = createClient();
    const channel = supabase
      .channel('realtime-teacher-requests')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'timesheets' },
        () => {
          loadData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadData]);

  // Active billing cycle key (prefer server payrollSettings if valid, else current TIU cycle)
  const effectiveActiveCycleKey = useMemo(() => {
    const settingsKey = formatPayrollCycleKey(payrollSettings?.start_date, payrollSettings?.end_date);
    return settingsKey || data.activeCycleKey || defaultActiveCycleKey;
  }, [payrollSettings?.start_date, payrollSettings?.end_date, data.activeCycleKey, defaultActiveCycleKey]);

  const effectiveActiveCycleRange = useMemo(() => {
    const parsed = parsePayrollCycleKey(effectiveActiveCycleKey);
    return parsed ? parsed.rangeLabel : activeTIUCycle.rangeLabel;
  }, [effectiveActiveCycleKey, activeTIUCycle.rangeLabel]);

  // Build interactive Cycle Selector options: Active Cycle (default) + available historical cycles newest-first
  const cycleOptions: CustomSelectOption[] = useMemo(() => {
    const historicalKeys = new Set<string>();
    for (const log of data.logs) {
      if (log.status === 'EXPIRED') continue;
      const key =
        (log.payrollCycle && parsePayrollCycleKey(log.payrollCycle) ? log.payrollCycle : null) ||
        (log.rawDate ? getPayrollCycleKeyForDate(log.rawDate) : '');
      if (key && key !== effectiveActiveCycleKey && parsePayrollCycleKey(key)) {
        historicalKeys.add(key);
      }
    }

    const sortedHistorical = Array.from(historicalKeys).sort((a, b) => b.localeCompare(a));

    return [
      { value: effectiveActiveCycleKey, label: `Active Cycle: ${effectiveActiveCycleRange}` },
      ...sortedHistorical.map((key) => {
        const parsed = parsePayrollCycleKey(key);
        return {
          value: key,
          label: parsed ? parsed.rangeLabel : key,
        };
      }),
    ];
  }, [data.logs, effectiveActiveCycleKey, effectiveActiveCycleRange]);

  // Ensure selectedCycleId always points to a valid option
  const activeSelectedCycleId = useMemo(() => {
    if (cycleOptions.some((o) => o.value === selectedCycleId)) {
      return selectedCycleId;
    }
    return effectiveActiveCycleKey;
  }, [cycleOptions, selectedCycleId, effectiveActiveCycleKey]);

  const selectedCycleLabel = useMemo(() => {
    return (
      cycleOptions.find((o) => o.value === activeSelectedCycleId)?.label ||
      `Active Cycle: ${effectiveActiveCycleRange}`
    );
  }, [cycleOptions, activeSelectedCycleId, effectiveActiveCycleRange]);

  // Scope logs, course breakdown, KPIs, and Monthly Slip strictly to the selected payrollCycle
  const selectedCycleData: TeacherPortalData = useMemo(() => {
    const isViewingActiveCycle = activeSelectedCycleId === effectiveActiveCycleKey;

    const scopedLogs = data.logs.filter((log) => {
      if (log.status === 'EXPIRED') return false;
      const isPending = log.status === 'PENDING' || log.status === 'PENDING_HOD_APPROVAL';
      if (isPending) {
        return isViewingActiveCycle;
      }
      const logCycleKey =
        (log.payrollCycle && parsePayrollCycleKey(log.payrollCycle) ? log.payrollCycle : null) ||
        (log.rawDate ? getPayrollCycleKeyForDate(log.rawDate) : '');
      return logCycleKey === activeSelectedCycleId;
    });

    const validNonRejectedLogs = scopedLogs.filter((l) => l.status !== 'REJECTED');
    const totalCycleHours = validNonRejectedLogs.reduce(
      (sum, l) => sum + (Number(l.duration) || 0),
      0
    );

    const courseMap = new Map<string, number>();
    for (const log of validNonRejectedLogs) {
      const code = log.courseCode || 'GEN';
      courseMap.set(code, (courseMap.get(code) || 0) + (Number(log.duration) || 0));
    }

    const palette = ['#721c3b', '#ffbe3b', '#0b1c30', '#4a6b82', '#6b7280'];
    const courseBreakdown = Array.from(courseMap.entries())
      .filter(([, hrs]) => hrs > 0)
      .map(([code, hrs], idx) => ({
        code,
        name: code,
        hours: hrs,
        percentage: totalCycleHours > 0 ? Math.round((hrs / totalCycleHours) * 100) : 0,
        color: palette[idx % palette.length],
        dotColor: palette[idx % palette.length],
      }));

    const approvedPayoutIqd = scopedLogs
      .filter((l) => l.status === 'APPROVED')
      .reduce((sum, l) => {
        const rateIqd =
          l.lockedRateIqd != null && Number(l.lockedRateIqd) > 0
            ? Math.round(Number(l.lockedRateIqd))
            : Math.round(Number(data.hourlyRate) || 0);
        return sum + Math.round((Number(l.duration) || 0) * rateIqd);
      }, 0);

    return {
      ...data,
      logs: scopedLogs,
      courseBreakdown,
      totalExtraHours: totalCycleHours,
      estimatedPayout: approvedPayoutIqd,
      grossAmount: approvedPayoutIqd,
      activeCycleKey: activeSelectedCycleId,
      activeCycleName: selectedCycleLabel,
      systemSettings: systemSettings || data.systemSettings,
    };
  }, [data, activeSelectedCycleId, effectiveActiveCycleKey, selectedCycleLabel, systemSettings]);

  const approvedHoursInCycle = useMemo(() => {
    return selectedCycleData.logs
      .filter((l) => l.status === 'APPROVED')
      .reduce((sum, l) => sum + (Number(l.duration) || 0), 0);
  }, [selectedCycleData.logs]);

  const userPerms = {
    ...(session.user?.custom_permissions || {}),
    ...(data.teacher?.custom_permissions || {}),
  } as Record<string, boolean>;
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

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      {/* Navigation Sidebar */}
      <Sidebar
        activeItem="teacher"
        activeRole={session.role || session.user?.role || 'TEACHER'}
        onOpenCurrencySettings={canViewCurrency ? () => setIsCurrencyModalOpen(true) : undefined}
        onOpenCycleSettings={canManageCycles ? () => setIsCycleModalOpen(true) : undefined}
      />

      {/* Main Container Offset by Sidebar */}
      <div className="portal-content-offset">
        {/* Top Header */}
        <Header
          breadcrumbCategory="TIU Academic Portal"
          breadcrumbPage="Teaching Portal & Logs"
          activeViewLabel={session.activeViewLabel || 'Teaching Faculty'}
          customPermissions={userPerms}
        />

        {/* Page Content */}
        <main
          className={`w-full ${session.isSimulating ? 'pt-32' : 'pt-24 sm:pt-28'} pb-16 px-3 sm:px-6 lg:px-8`}
        >
          <div className="max-w-7xl mx-auto space-y-5 pt-2">
            {/* Formal Institutional Portal Header + Interactive Cycle Selector */}
            <TeacherHero
              teacherName={session.user?.name || data.teacher.name || 'Faculty Member'}
              departmentFaculty={
                (typeof data.teacher?.department === 'object' && data.teacher?.department?.name) ||
                (typeof data.teacher?.department === 'string' && data.teacher?.department) ||
                data.logs[0]?.departmentName ||
                'Academic Department'
              }
              semester="Academic Year 2026–2027"
              selectedCycleId={activeSelectedCycleId}
              cycleOptions={cycleOptions}
              onSelectCycle={setSelectedCycleId}
              weeklyCap={
                data.teacher.max_weekly_hours != null
                  ? Number(data.teacher.max_weekly_hours)
                  : data.weeklyCapHours || 8.0
              }
              approvedHoursInCycle={approvedHoursInCycle}
              onDownloadSlip={() => setIsSlipModalOpen(true)}
            />

            {/* Top Metric Cards (3 Columns: Approved Extra Hours, Pending Review Hours, Cycle Payout) */}
            <TeacherMetricCards data={selectedCycleData} />

            {/* Course Distribution (Hidden automatically when 0 recorded course hours in selected cycle) */}
            <TeacherActivityDistribution data={selectedCycleData} />

            {/* Detailed Extra Hours Log (Data Table: Course, Breakdown, HoD, Class Date, Status, Action) */}
            <TeacherLogsTable logs={selectedCycleData.logs} teacher={selectedCycleData.teacher} />
          </div>
        </main>
      </div>

      {/* Monthly Payslip Modal (Scoped to Currently Selected Cycle) */}
      <MonthlySlipModal
        isOpen={isSlipModalOpen}
        onClose={() => setIsSlipModalOpen(false)}
        data={selectedCycleData}
      />

      {/* Currency Settings Modal */}
      {canViewCurrency && systemSettings && (
        <CurrencySettingsModal
          isOpen={isCurrencyModalOpen}
          onClose={() => setIsCurrencyModalOpen(false)}
          exchangeRate={systemSettings.exchange_rate}
          financeCanEditExchange={canEditCurrency}
          onSave={async (newRate) => {
            const ok = await updateSystemSettings({ exchange_rate: newRate });
            if (ok) {
              setSystemSettings((prev) => (prev ? { ...prev, exchange_rate: newRate } : null));
              showToast(
                'Currency Updated',
                `System exchange rate updated to ${(newRate / 100).toLocaleString()} IQD / $1.`
              );
            }
          }}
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

      {/* Toast Notification */}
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
