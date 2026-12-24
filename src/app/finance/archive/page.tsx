'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  HistoricalCycleOption,
} from '@/lib/services/payrollService';
import {
  getPayrollSettings,
  updatePayrollSettings,
  getDefaultPayrollSettings,
} from '@/lib/services/payrollSettingsService';
import { getSystemSettings } from '@/lib/services/systemSettingsService';
import { getHierarchyData } from '@/lib/services/hierarchyService';
import { useSession } from '@/lib/context/SessionContext';
import { printCashSlipsWindow } from '@/lib/utils/printCashSlips';
import { PayrollDisbursalSummary, EMPTY_PAYROLL_DATA } from '@/types/payroll';
import { Department, Faculty, PayrollSettings } from '@/types/database';
import { ArrowLeft, CheckCircle2, Lock, ShieldAlert } from 'lucide-react';

export default function PaymentArchivePage() {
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
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const initializedCycleRef = useRef(false);
  const [viewMode, setViewMode] = useState<'by-department' | 'flat-list'>('by-department');
  const [statusFilter] = useState<'all' | 'finalized' | 'pending'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Row selection state for re-printing archive slips
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [isProcessingPrint, setIsProcessingPrint] = useState(false);

  // Currency State
  const [currency, setCurrency] = useState<'USD' | 'IQD'>('IQD');
  const [exchangeRate, setExchangeRate] = useState<number>(150000);
  const [iqdRoundingStep, setIqdRoundingStep] = useState<number>(250);

  // Modals state
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isCycleSettingsModalOpen, setIsCycleSettingsModalOpen] = useState(false);
  const [isCurrencySettingsModalOpen, setIsCurrencySettingsModalOpen] = useState(false);
  const [isCashSlipsModalOpen, setIsCashSlipsModalOpen] = useState(false);

  const currentRole = session.user?.role || session.role || 'TEACHER';
  const sessionChecked = Boolean(session.user || session.realUser || session.role) || mounted;

  const canManageCycles = session.isSuperAdmin || (session.hasPermission?.('can_lock_cycles') ?? false);
  const canViewCurrency = session.isSuperAdmin || (session.hasPermission?.('can_view_currency_settings') ?? false);
  const canEditCurrency = session.isSuperAdmin || (session.hasPermission?.('can_manage_currency') ?? false);
  const canExportCSV = session.isSuperAdmin || (session.hasPermission?.('can_export_csv') ?? false);
  const canGenerateReport = session.isSuperAdmin || (session.hasPermission?.('can_generate_payroll_report') ?? false);
  const canViewPaymentArchive = session.isSuperAdmin || (session.hasPermission?.('can_view_payment_archive') ?? false);
  const canViewAllDepartments = session.isSuperAdmin || (session.hasPermission?.('can_view_all_departments') ?? false);

  // Toast notifications
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const showToast = (title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  const loadData = async (monthVal: string) => {
    if (!canViewPaymentArchive) return;
    try {
      const opts = {
        status: 'PAID' as const,
        month: monthVal && monthVal !== 'all' ? monthVal : undefined,
      };

      const [loadedSummary, loadedSettings, loadedCycles, loadedSystemSettings, hierarchy] = await Promise.all([
        getPayrollDisbursalSummary(opts),
        getPayrollSettings(),
        getHistoricalPayrollCycles('PAID'),
        getSystemSettings(),
        getHierarchyData(),
      ]);
      setSummary(loadedSummary);
      setSettings(loadedSettings);
      setAvailableCycles(loadedCycles);
      setAllDepartments(hierarchy.departments || []);
      setAllFaculties(hierarchy.faculties || []);

      // Update currency states from DB settings
      setCurrency(loadedSystemSettings.base_currency);
      setExchangeRate(loadedSystemSettings.exchange_rate);
      setIqdRoundingStep(loadedSystemSettings.iqd_cash_rounding_step ?? 250);
    } catch (err) {
      console.error('Error loading payment archive data:', err);
    }
  };

  // Initial mount: default strictly to the most recent cycle containing >= 1 PAID record
  // (falling back to 'active' if no archived payouts exist yet), keeping 'All Archived Cycles' selectable.
  useEffect(() => {
    if (!canViewPaymentArchive) return;
    let ignore = false;
    async function initializeArchive() {
      try {
        const [loadedCycles, loadedSettings, loadedSystemSettings, hierarchy] = await Promise.all([
          getHistoricalPayrollCycles('PAID'),
          getPayrollSettings(),
          getSystemSettings(),
          getHierarchyData(),
        ]);
        if (ignore) return;

        const latestWithPayouts = loadedCycles.find(
          (c) => c.value !== 'all' && (c.count ?? 0) > 0
        );
        const defaultCycle = latestWithPayouts ? latestWithPayouts.value : 'active';

        setAvailableCycles(loadedCycles);
        setSettings(loadedSettings);
        setAllDepartments(hierarchy.departments || []);
        setAllFaculties(hierarchy.faculties || []);
        setCurrency(loadedSystemSettings.base_currency);
        setExchangeRate(loadedSystemSettings.exchange_rate);
        setIqdRoundingStep(loadedSystemSettings.iqd_cash_rounding_step ?? 250);

        initializedCycleRef.current = true;
        setSelectedMonth(defaultCycle);

        const loadedSummary = await getPayrollDisbursalSummary({
          status: 'PAID',
          month: defaultCycle !== 'all' ? defaultCycle : undefined,
        });
        if (!ignore) {
          setSummary(loadedSummary);
        }
      } catch (err) {
        console.error('Error initializing payment archive:', err);
      }
    }
    initializeArchive();
    return () => {
      ignore = true;
    };
  }, [canViewPaymentArchive]);

  // Reload whenever the user switches cycles after initialization
  const prevMonthRef = useRef<string>('');
  useEffect(() => {
    if (!canViewPaymentArchive || !initializedCycleRef.current || !selectedMonth) return;
    if (!prevMonthRef.current) {
      prevMonthRef.current = selectedMonth;
      return;
    }
    if (prevMonthRef.current === selectedMonth) return;
    prevMonthRef.current = selectedMonth;
    loadData(selectedMonth);
  }, [selectedMonth, canViewPaymentArchive]);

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

  // Removed auto-select all rows on load so checkboxes default to unchecked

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

  // Filter counts
  const counts = useMemo(() => {
    return {
      all: summary.eligibleTeachersCount,
      finalized: summary.finalizedCount,
      pending: summary.pendingDisbursalCount,
    };
  }, [summary]);

  // Handle Export CSV
  const handleExportCSV = () => {
    if (!canExportCSV) return;
    exportPayrollToCSV(effectiveDepartments, currency, exchangeRate, iqdRoundingStep, `TIU_Payment_Archive_${selectedMonth}.csv`);
    showToast(
      'Payment Archive Export Downloaded',
      `TIU_Payment_Archive_${selectedMonth}.csv generated with settled payment audit records.`
    );
  };

  // Handle Save Cycle Settings from Modal
  const handleSaveCycleSettings = async (updated: Partial<PayrollSettings>) => {
    const res = await updatePayrollSettings(updated);
    if (res.data) {
      setSettings(res.data);
    }
    const refreshedSummary = await getPayrollDisbursalSummary({
      status: 'PAID',
      month: selectedMonth !== 'all' ? selectedMonth : undefined,
    });
    setSummary(refreshedSummary);
    showToast(
      'Cycle Settings Saved',
      `Active cycle settings updated: ${refreshedSummary.activeCycleLabel}`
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

  // Re-print cash slips from archive
  const handleReprintCashSlips = () => {
    if (selectedRows.length === 0) return;

    setIsProcessingPrint(true);
    try {
      printCashSlipsWindow(
        selectedRows,
        selectedMonth === 'all' ? 'Historical Payment Archive' : selectedMonth,
        summary.batchReferenceId,
        currency,
        exchangeRate,
        iqdRoundingStep
      );
      setIsCashSlipsModalOpen(true);
      showToast(
        'Archive Cash Slips Opened',
        `Re-printing postcard vouchers for ${selectedRows.length} archived faculty records.`
      );
    } catch (err) {
      console.error('Error reprinting slips from archive:', err);
      showToast('Print Error', 'Could not open print window.');
    } finally {
      setIsProcessingPrint(false);
    }
  };

  // Active label for header
  const cycleHeaderLabel = useMemo(() => {
    if (selectedMonth === 'all') return 'All Archived Cycles';
    const found = availableCycles.find((c) => c.value === selectedMonth);
    return found ? found.label : selectedMonth;
  }, [selectedMonth, availableCycles]);

  if (sessionChecked && !canViewPaymentArchive) {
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
                403 Forbidden • Payment Archive Permission Required
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Payment Archive Access Blocked
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed mb-6 max-w-lg mx-auto">
                You are currently signed in with the <strong className="text-slate-900 font-semibold">{session.activeViewLabel || currentRole}</strong> role.
                The Payment Archive portal requires the{' '}
                <code className="bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded font-mono text-xs">can_view_payment_archive</code> permission.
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
      {/* Navigation Sidebar with Payment Archive active item */}
      <Sidebar
        activeItem="payment-archive"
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
          breadcrumbPage="Payment Archive &amp; Historical Disbursals"
        />

        {/* Page Content */}
        <main className="w-full pt-20 pb-28 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-6">
            {/* Header: Title and Consolidated Archive Cycle Selector Dropdown */}
            <PayrollHeader
              title="Payment Archive"
              subtitle="Historical Disbursed Remuneration Records (Paid Cash Slips)"
              selectedCycle={selectedMonth}
              onCycleChange={(val) => {
                setSelectedMonth(val);
                setSelectedRowIds(new Set());
              }}
              availableCycles={availableCycles}
              isLocked={false}
              onOpenCycleSettings={canManageCycles ? () => setIsCycleSettingsModalOpen(true) : undefined}
            />

            {/* Summary Metric Cards */}
            <PayrollMetricCards
              summary={effectiveSummary}
              currency={currency}
              exchangeRate={exchangeRate}
              roundingStep={iqdRoundingStep}
              isArchive={true}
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
            />
          </div>
        </main>

        {/* Dynamic Sticky Bottom Bar Adapted for Historical Archive */}
        {selectedRows.length > 0 && (
          <StickyDisbursalBar
            summary={effectiveSummary}
            selectedRows={selectedRows}
            onPrintCashSlipsAndPay={handleReprintCashSlips}
            isProcessing={isProcessingPrint}
            barTitle="Payment Archive"
            actionButtonLabel="Re-Print Selected Slips"
            statusBadgeLabel="Archived & Settled as Paid"
            grossLabel="TOTAL ARCHIVED PAYOUT"
            emptyHint="Select faculty rows using the checkboxes above to re-print archived cash voucher slips."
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
        onClose={() => setIsReportModalOpen(false)}
        onExportCSV={canExportCSV ? handleExportCSV : undefined}
        canExportCSV={canExportCSV}
        currency={currency}
        exchangeRate={exchangeRate}
        roundingStep={iqdRoundingStep}
        isCycleLocked={true}
      />

      {/* Cycle Configuration Modal */}
      <CycleSettingsModal
        isOpen={isCycleSettingsModalOpen}
        onClose={() => setIsCycleSettingsModalOpen(false)}
        settings={settings}
        onSave={handleSaveCycleSettings}
      />

      {/* Cash Slips Postcard Preview & Print Modal */}
      <CashSlipsModal
        isOpen={isCashSlipsModalOpen}
        onClose={() => setIsCashSlipsModalOpen(false)}
        selectedRows={selectedRows}
        activeCycleLabel={`Payment Archive: ${cycleHeaderLabel}`}
        batchReferenceId={summary.batchReferenceId}
        currency={currency}
        exchangeRate={exchangeRate}
        roundingStep={iqdRoundingStep}
        onPrintWindow={() =>
          printCashSlipsWindow(
            selectedRows,
            `Payment Archive: ${cycleHeaderLabel}`,
            summary.batchReferenceId,
            currency,
            exchangeRate,
            iqdRoundingStep
          )
        }
      />

      <CurrencySettingsModal
        isOpen={isCurrencySettingsModalOpen}
        onClose={() => setIsCurrencySettingsModalOpen(false)}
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
