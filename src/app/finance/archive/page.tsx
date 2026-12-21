'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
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
import {
  getSystemSettings,
  updateSystemSettings,
  checkCanManageCycles,
} from '@/lib/services/systemSettingsService';
import { useSession } from '@/lib/context/SessionContext';
import { printCashSlipsWindow } from '@/lib/utils/printCashSlips';
import { PayrollDisbursalSummary, EMPTY_PAYROLL_DATA } from '@/types/payroll';
import { PayrollSettings } from '@/types/database';
import { CheckCircle2, ArchiveRestore } from 'lucide-react';

export default function PaymentArchivePage() {
  const session = useSession();
  const [summary, setSummary] = useState<PayrollDisbursalSummary>(EMPTY_PAYROLL_DATA);
  const [settings, setSettings] = useState<PayrollSettings>(getDefaultPayrollSettings());
  const [availableCycles, setAvailableCycles] = useState<HistoricalCycleOption[]>([]);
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

  const canManageCycles = session.hasPermission?.('can_lock_cycles') ?? false;
  const canViewCurrency = session.hasPermission?.('can_view_currency_settings') ?? false;
  const canExportPayroll = session.hasPermission?.('can_export_payroll') ?? false;
  const canExportCSV = session.hasPermission?.('can_export_csv') ?? false;
  const canGenerateReport = session.hasPermission?.('can_generate_payroll_report') ?? false;
  const canViewPaymentArchive = session.hasPermission?.('can_view_payment_archive') ?? false;

  // Toast notifications
  const [toastMessage, setToastMessage] = useState<{ title: string; desc: string } | null>(null);

  const showToast = (title: string, desc: string) => {
    setToastMessage({ title, desc });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  const loadData = async (monthVal: string) => {
    try {
      const opts = {
        status: 'PAID' as const,
        month: monthVal && monthVal !== 'all' ? monthVal : undefined,
      };

      const [loadedSummary, loadedSettings, loadedCycles, loadedSystemSettings] = await Promise.all([
        getPayrollDisbursalSummary(opts),
        getPayrollSettings(),
        getHistoricalPayrollCycles('PAID'),
        getSystemSettings(),
      ]);
      setSummary(loadedSummary);
      setSettings(loadedSettings);
      setAvailableCycles(loadedCycles);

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
    let ignore = false;
    async function initializeArchive() {
      try {
        const [loadedCycles, loadedSettings, loadedSystemSettings] = await Promise.all([
          getHistoricalPayrollCycles('PAID'),
          getPayrollSettings(),
          getSystemSettings(),
        ]);
        if (ignore) return;

        const latestWithPayouts = loadedCycles.find(
          (c) => c.value !== 'all' && (c.count ?? 0) > 0
        );
        const defaultCycle = latestWithPayouts ? latestWithPayouts.value : 'active';

        setAvailableCycles(loadedCycles);
        setSettings(loadedSettings);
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
  }, []);

  // Reload whenever the user switches cycles after initialization
  const prevMonthRef = useRef<string>('');
  useEffect(() => {
    if (!initializedCycleRef.current || !selectedMonth) return;
    if (!prevMonthRef.current) {
      prevMonthRef.current = selectedMonth;
      return;
    }
    if (prevMonthRef.current === selectedMonth) return;
    prevMonthRef.current = selectedMonth;
    loadData(selectedMonth);
  }, [selectedMonth]);

  // Collect all faculty rows across departments
  const allRows = useMemo(() => {
    return summary.departments.flatMap((d) => d.rows);
  }, [summary]);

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
    exportPayrollToCSV(summary.departments, currency, exchangeRate, iqdRoundingStep, `TIU_Payment_Archive_${selectedMonth}.csv`);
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
    setExchangeRate(newExchangeRate);
    await updateSystemSettings({ exchange_rate: newExchangeRate });
    showToast(
      'Currency Settings Saved',
      `Exchange rate updated to ${newExchangeRate} IQD / $100`
    );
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
              summary={summary}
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
              departments={summary.departments}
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
            summary={summary}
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
        summary={summary}
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        onExportCSV={handleExportCSV}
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
