'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { PayrollHeader } from '@/components/payroll/PayrollHeader';
import { PayrollMetricCards } from '@/components/payroll/PayrollMetricCards';
import { PayrollViewControls } from '@/components/payroll/PayrollViewControls';
import { DepartmentAccordions } from '@/components/payroll/DepartmentAccordions';
import { StickyDisbursalBar } from '@/components/payroll/StickyDisbursalBar';
import { PayrollReportModal } from '@/components/payroll/PayrollReportModal';
import { CycleSettingsModal } from '@/components/payroll/CycleSettingsModal';
import { CurrencySettingsModal } from '@/components/payroll/CurrencySettingsModal';
import { CashSlipsModal } from '@/components/payroll/CashSlipsModal';
import {
  exportPayrollToCSV,
  getPayrollDisbursalSummary,
  getHistoricalPayrollCycles,
  markTimesheetsPaid,
  HistoricalCycleOption,
} from '@/lib/services/payrollService';
import {
  getPayrollSettings,
  updatePayrollSettings,
  getDefaultPayrollSettings,
} from '@/lib/services/payrollSettingsService';
import { getSystemSettings } from '@/lib/services/systemSettingsService';
import { getHierarchyData } from '@/lib/services/hierarchyService';
import { printCashSlipsWindow } from '@/lib/utils/printCashSlips';
import { formatCurrencyAmount } from '@/lib/utils/currency';
import { createClient } from '@/lib/supabase/client';
import { useSession } from '@/lib/context/SessionContext';
import { PayrollDisbursalSummary, EMPTY_PAYROLL_DATA } from '@/types/payroll';
import { Department, Faculty, PayrollSettings } from '@/types/database';
import { ArrowLeft, CheckCircle2, Lock, ShieldAlert } from 'lucide-react';

export default function PayrollPage() {
  const session = useSession();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const [summary, setSummary] = useState<PayrollDisbursalSummary>(EMPTY_PAYROLL_DATA);
  const [settings, setSettings] = useState<PayrollSettings>(getDefaultPayrollSettings());
  const [availableCycles, setAvailableCycles] = useState<HistoricalCycleOption[]>([]);
  const [allDepartments, setAllDepartments] = useState<Department[]>([]);
  const [allFaculties, setAllFaculties] = useState<Faculty[]>([]);
  const [selectedMonth, setSelectedMonth] = useState('active');
  const [viewMode, setViewMode] = useState<'by-department' | 'flat-list'>('by-department');
  const [statusFilter] = useState<'all' | 'finalized' | 'pending'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Currency state
  const [currency, setCurrency] = useState<'USD' | 'IQD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState<number>(150000);
  const [iqdRoundingStep, setIqdRoundingStep] = useState<number>(250);
  const [financeCanEditExchange, setFinanceCanEditExchange] = useState(true);

  // Row selection state for cash disbursal
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [isProcessingPayout, setIsProcessingPayout] = useState(false);

  // Modals state
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isCycleSettingsModalOpen, setIsCycleSettingsModalOpen] = useState(false);
  const [isCurrencySettingsModalOpen, setIsCurrencySettingsModalOpen] = useState(false);
  const [isCashSlipsModalOpen, setIsCashSlipsModalOpen] = useState(false);

  const userPerms = (session.user?.custom_permissions || {}) as Record<string, boolean>;
  const currentRole = session.user?.role || session.role || 'TEACHER';
  const sessionChecked = Boolean(session.user || session.realUser || session.role) || mounted;

  const canViewFinance = session.hasPermission?.('can_view_finance') ?? false;
  const canViewFinancePortal = session.isSuperAdmin || canViewFinance;

  const canManageCycles = session.isSuperAdmin || (session.hasPermission?.('can_lock_cycles') ?? false);
  const canViewCurrency = session.isSuperAdmin || (session.hasPermission?.('can_view_currency_settings') ?? false);
  const canEditCurrency = session.isSuperAdmin || (session.hasPermission?.('can_manage_currency') ?? false);
  const canViewAllDepartments = session.isSuperAdmin || (session.hasPermission?.('can_view_all_departments') ?? false);
  const canExportCSV = session.isSuperAdmin || (session.hasPermission?.('can_export_csv') ?? false);
  const canGenerateReport = session.isSuperAdmin || (session.hasPermission?.('can_generate_payroll_report') ?? false);

  const handleCloseCurrencyModal = () => {
    setIsCurrencySettingsModalOpen(false);
  };

  const handleCloseCycleModal = () => {
    setIsCycleSettingsModalOpen(false);
  };

  const handleCloseReportModal = () => {
    setIsReportModalOpen(false);
  };

  // Toast notifications
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const showToast = (title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  const loadData = async (monthVal = selectedMonth) => {
    if (!canViewFinancePortal) return;
    try {
      const opts = {
        status: 'APPROVED' as const,
        month: monthVal !== 'all' ? monthVal : undefined,
      };

      const [loadedSummary, loadedSettings, loadedCycles, loadedSystemSettings, hierarchy] = await Promise.all([
        getPayrollDisbursalSummary(opts),
        getPayrollSettings(),
        getHistoricalPayrollCycles('APPROVED'),
        getSystemSettings(),
        getHierarchyData(),
      ]);
      setSummary(loadedSummary);
      setSettings(loadedSettings);
      setAllDepartments(hierarchy.departments || []);
      setAllFaculties(hierarchy.faculties || []);
      setCurrency(loadedSystemSettings.base_currency);
      setExchangeRate(loadedSystemSettings.exchange_rate);
      setIqdRoundingStep(loadedSystemSettings.iqd_cash_rounding_step ?? 250);
      setFinanceCanEditExchange(canEditCurrency);
      setAvailableCycles(
        loadedCycles.map((c) =>
          c.value === 'all' ? { ...c, label: 'All Active Approved' } : c
        )
      );
    } catch (err) {
      console.error('Error loading payroll data and settings:', err);
    }
  };

  // Realtime subscription for requests/timesheets changes so Finance updates instantly
  useEffect(() => {
    if (!canViewFinancePortal) return;
    loadData(selectedMonth);

    const supabase = createClient();
    const channel = supabase
      .channel('realtime-finance-requests')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'timesheets' },
        () => {
          loadData(selectedMonth);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedMonth, canViewFinancePortal]);

  // Handle URL action triggers from sidebar navigation (?action=cycle | currency | report | export)
  useEffect(() => {
    if (!canViewFinancePortal || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    if (action === 'cycle' && canManageCycles) {
      setIsCycleSettingsModalOpen(true);
    } else if (action === 'currency' && canViewCurrency) {
      setIsCurrencySettingsModalOpen(true);
    } else if (action === 'report' && canGenerateReport) {
      setIsReportModalOpen(true);
    } else if (action === 'export' && canExportCSV) {
      handleExportCSV();
    }
  }, [canViewFinancePortal, canManageCycles, canViewCurrency, canGenerateReport, canExportCSV]);

  // Filter departments strictly based on can_view_all_departments (fail closed when false and no dept/faculty scope)
  const effectiveDepartments = useMemo(() => {
    if (canViewAllDepartments || session.isSuperAdmin) {
      return summary.departments;
    }
    const allowedDeptIds = new Set<string>();
    if (session.user?.department_id) {
      allowedDeptIds.add(session.user.department_id);
    }
    if (Array.isArray(session.user?.department_ids)) {
      session.user.department_ids.forEach((id) => {
        if (id) allowedDeptIds.add(id);
      });
    }
    if (Array.isArray(session.user?.managed_department_ids)) {
      session.user.managed_department_ids.forEach((id) => {
        if (id) allowedDeptIds.add(id);
      });
    }
    if (session.hasRole?.('DEAN')) {
      const deanFacultyIds = new Set<string>(
        [
          session.user?.managed_faculty_id,
          ...allFaculties
            .filter((f) => session.user?.id && f.dean_user_id === session.user.id)
            .map((f) => f.id),
        ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      );
      allDepartments.forEach((d) => {
        if (d.faculty_id && deanFacultyIds.has(d.faculty_id)) {
          allowedDeptIds.add(d.id);
        }
      });
    }
    if (allowedDeptIds.size === 0) return [];
    return summary.departments.filter((d) => allowedDeptIds.has(d.id));
  }, [summary.departments, canViewAllDepartments, session, allDepartments, allFaculties]);

  // Single Source of Truth: synchronize KPI cards with the exact department dataset
  const effectiveSummary = useMemo(() => {
    if (effectiveDepartments === summary.departments) {
      return summary;
    }
    const totalHours = effectiveDepartments.reduce((acc, d) => acc + d.totalDeptHours, 0);
    const totalGross = effectiveDepartments.reduce((acc, d) => acc + d.subtotalGross, 0);
    const facultyCount = effectiveDepartments.reduce((acc, d) => acc + d.facultyCount, 0);
    return {
      ...summary,
      totalExtraHoursBilled: totalHours,
      totalPayrollUSD: totalGross,
      eligibleTeachersCount: facultyCount,
      finalizedCount: facultyCount,
      departments: effectiveDepartments,
    };
  }, [summary, effectiveDepartments]);

  // Collect all faculty rows across permitted departments
  const allRows = useMemo(() => {
    return effectiveDepartments.flatMap((d) => d.rows);
  }, [effectiveDepartments]);

  // Selected faculty rows
  const selectedRows = useMemo(() => {
    return allRows.filter((r) => selectedRowIds.has(r.id));
  }, [allRows, selectedRowIds]);

  // Toggle single row
  const handleToggleRow = (id: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Toggle multiple rows
  const handleToggleAllRows = (newIds: string[]) => {
    setSelectedRowIds(new Set(newIds));
  };

  // Filter counts strictly driven by effectiveSummary
  const counts = useMemo(() => {
    return {
      all: effectiveSummary.eligibleTeachersCount,
      finalized: effectiveSummary.finalizedCount,
      pending: effectiveSummary.pendingDisbursalCount,
    };
  }, [effectiveSummary]);

  // Handle Export CSV
  const handleExportCSV = () => {
    if (!canExportCSV) return;
    exportPayrollToCSV(effectiveDepartments, currency, exchangeRate, iqdRoundingStep);
    showToast(
      'Payroll Export Downloaded',
      'TIU_Payroll_Cash_Disbursal.csv generated with timestamp audit columns.'
    );
  };

  // Handle Save Cycle Settings from Modal
  const handleSaveCycleSettings = async (updated: Partial<PayrollSettings>) => {
    const res = await updatePayrollSettings(updated);
    if (res.data) {
      setSettings(res.data);
    }
    const refreshedSummary = await getPayrollDisbursalSummary({
      status: 'APPROVED',
      month: selectedMonth !== 'all' ? selectedMonth : undefined,
    });
    setSummary(refreshedSummary);
    showToast(
      'Cycle Settings Saved',
      `Active payroll cycle updated: ${refreshedSummary.activeCycleLabel}${updated.is_locked ? ' • SYSTEM LOCKED' : ''
      }`
    );
  };

  // Handle Save Currency Settings from Modal
  const handleSaveCurrencySettings = async (newExchangeRate: number) => {
    try {
      const res = await fetch('/api/currency-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exchange_rate: newExchangeRate }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        showToast('Currency Update Failed', json?.error || `HTTP ${res.status}`);
        return;
      }
      setExchangeRate(newExchangeRate);
      showToast(
        'Currency Settings Saved',
        `Exchange rate updated to ${newExchangeRate} IQD / $100`
      );
    } catch (err) {
      console.error('Failed to save currency settings:', err);
      showToast('Currency Update Failed', 'Unable to save exchange rate.');
    }
  };

  // Handle Print Cash Slips & Mark Paid in database
  const handlePrintCashSlipsAndPay = async () => {
    if (selectedRows.length === 0) return;

    setIsProcessingPayout(true);
    try {
      // 1. Collect all timesheet IDs for selected faculty members
      const selectedTimesheetIds = Array.from(new Set(selectedRows.flatMap((r) => r.timesheetIds)));

      // 2. Mark timesheets from APPROVED to PAID via server service
      if (selectedTimesheetIds.length > 0) {
        const payRes = await markTimesheetsPaid(selectedTimesheetIds);
        if (!payRes.success) {
          console.error('Failed to mark timesheets as PAID:', payRes.error);
          showToast(
            'Payment Warning',
            `Cash slips printed, but updating status to PAID in database had an issue: ${payRes.error || 'Check permissions'}`
          );
        }
      }

      // 3. Open styled printable HTML window for postcard vouchers
      printCashSlipsWindow(
        selectedRows,
        summary.activeCycleLabel || 'Active Cycle',
        summary.batchReferenceId,
        currency,
        exchangeRate,
        iqdRoundingStep
      );

      // 4. Open preview modal
      setIsCashSlipsModalOpen(true);

      const totalPaid = selectedRows.reduce((acc, r) => acc + r.calculatedGross, 0);
      const amountStr = formatCurrencyAmount(totalPaid, currency, exchangeRate, { showCurrencySuffix: true });

      showToast(
        'Cash Slips Generated & Marked Paid',
        `Disbursed ${amountStr} for ${selectedRows.length} faculty members. Status updated to PAID.`
      );

      // 5. Clear selection and reload fresh summary from Supabase
      setSelectedRowIds(new Set());
      await loadData(selectedMonth);
    } catch (err) {
      console.error('Failed to disburse cash and print slips:', err);
      showToast('Disbursal Error', 'An unexpected error occurred during cash disbursal.');
    } finally {
      setIsProcessingPayout(false);
    }
  };

  // Render explicit 403 Access Denied screen (no blank page or self-redirect loop)
  if (sessionChecked && !canViewFinancePortal) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={currentRole} />
        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Finance"
            breadcrumbPage="Access Denied"
            activeViewLabel={session.activeViewLabel || currentRole}
          />
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-800 text-xs font-bold uppercase tracking-wider mb-3 border border-red-200">
                <Lock className="w-3.5 h-3.5 text-[#ba1a1a]" />
                403 Forbidden • Finance Clearance Required
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Payroll &amp; Finance Portal Access Blocked
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed mb-6 max-w-lg mx-auto">
                You are currently signed in with the <strong className="text-slate-900 font-semibold">{session.activeViewLabel || currentRole}</strong> role.
                The Payroll &amp; Finance portal requires the{' '}
                <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded font-mono text-xs">can_view_finance</code> permission.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 border-t border-slate-100">
                <Link
                  href="/"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors shadow-2xs"
                >
                  <ArrowLeft className="w-4 h-4 text-slate-400" />
                  <span>Return to Authorized Portal</span>
                </Link>
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      {/* Navigation Sidebar with Payroll & Finance highlighted in burgundy */}
      <Sidebar
        activeItem="payroll"
        onExportCSV={canExportCSV ? handleExportCSV : undefined}
        onOpenCycleSettings={canManageCycles ? () => setIsCycleSettingsModalOpen(true) : undefined}
        onGenerateReport={canGenerateReport ? () => setIsReportModalOpen(true) : undefined}
        onOpenCurrencySettings={canViewCurrency ? () => setIsCurrencySettingsModalOpen(true) : undefined}
      />

      {/* Main Content Container Offset by Sidebar */}
      <div className="portal-content-offset">
        {/* Global Header */}
        <Header
          breadcrumbCategory="TIU Central Finance"
          breadcrumbPage="Payroll &amp; Remuneration Disbursal"
          activeViewLabel={session.activeViewLabel || 'Finance'}
          customPermissions={userPerms}
        />

        {/* Page Content */}
        <main className="w-full pt-20 pb-28 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Header: Title and Consolidated Cycle Selector Dropdown */}
            <PayrollHeader
              title="Payroll & Finance Disbursal"
              subtitle="Monthly Extra Hours Remuneration Summary (Approved for Disbursal)"
              selectedCycle={selectedMonth}
              onCycleChange={(val) => {
                setSelectedMonth(val);
                setSelectedRowIds(new Set());
              }}
              availableCycles={availableCycles}
              isLocked={settings.is_locked}
              onOpenCycleSettings={canManageCycles ? () => setIsCycleSettingsModalOpen(true) : undefined}
            />

            {/* Summary Metric Cards */}
            <PayrollMetricCards
              summary={effectiveSummary}
              currency={currency}
              exchangeRate={exchangeRate}
              roundingStep={iqdRoundingStep}
            />

            {/* View Controls & Search Bar */}
            <PayrollViewControls
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
            />

            {/* Grouped Department Accordions & Data Table */}
            <DepartmentAccordions
              departments={effectiveDepartments}
              viewMode={viewMode}
              searchQuery={searchQuery}
              statusFilter={statusFilter}
              selectedRowIds={selectedRowIds}
              onToggleRow={handleToggleRow}
              onToggleAllRows={handleToggleAllRows}
              currency={currency}
              exchangeRate={exchangeRate}
              roundingStep={iqdRoundingStep}
              emptyArchiveHref="/finance/archive"
            />
          </div>
        </main>

        {/* Dynamic Sticky Bottom Disbursal Bar */}
        {selectedRows.length > 0 && (
          <StickyDisbursalBar
            summary={summary}
            selectedRows={selectedRows}
            onPrintCashSlipsAndPay={handlePrintCashSlipsAndPay}
            isProcessing={isProcessingPayout}
            currency={currency}
            exchangeRate={exchangeRate}
            roundingStep={iqdRoundingStep}
          />
        )}
      </div>

      {/* Report Modal */}
      <PayrollReportModal
        summary={effectiveSummary}
        isOpen={isReportModalOpen && canGenerateReport}
        onClose={handleCloseReportModal}
        onExportCSV={canExportCSV ? handleExportCSV : undefined}
        canExportCSV={canExportCSV}
        currency={currency}
        exchangeRate={exchangeRate}
        roundingStep={iqdRoundingStep}
        isCycleLocked={settings.is_locked}
      />

      {/* Cycle Configuration & System Lock Modal */}
      <CycleSettingsModal
        isOpen={isCycleSettingsModalOpen}
        onClose={handleCloseCycleModal}
        settings={settings}
        onSave={handleSaveCycleSettings}
      />

      {/* Cash Slips Postcard Preview & Print Modal */}
      <CashSlipsModal
        isOpen={isCashSlipsModalOpen}
        onClose={() => setIsCashSlipsModalOpen(false)}
        selectedRows={selectedRows}
        activeCycleLabel={summary.activeCycleLabel || 'Active Cycle'}
        batchReferenceId={summary.batchReferenceId}
        currency={currency}
        exchangeRate={exchangeRate}
        roundingStep={iqdRoundingStep}
        onPrintWindow={() =>
          printCashSlipsWindow(
            selectedRows,
            summary.activeCycleLabel || 'Active Cycle',
            summary.batchReferenceId,
            currency,
            exchangeRate,
            iqdRoundingStep
          )
        }
      />

      <CurrencySettingsModal
        isOpen={isCurrencySettingsModalOpen}
        onClose={handleCloseCurrencyModal}
        exchangeRate={exchangeRate}
        onSave={handleSaveCurrencySettings}
        financeCanEditExchange={canEditCurrency}
      />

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
