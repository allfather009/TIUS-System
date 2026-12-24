'use client';

import React, { useState, useMemo } from 'react';
import { X, Printer, Download, Users, Building2 } from 'lucide-react';
import { PayrollDisbursalSummary, PayrollFacultyRow } from '@/types/payroll';
import { formatSplitCashPayout, getIqdPerUsd } from '@/lib/utils/currency';
import {
  printDepartmentRosterWindow,
  printDepartmentSummaryWindow,
  DepartmentTeacherRow,
  DepartmentRosterGroup,
  DepartmentSummaryRow,
} from '@/lib/utils/printPayrollReport';

interface PayrollReportModalProps {
  summary: PayrollDisbursalSummary;
  isOpen: boolean;
  onClose: () => void;
  onExportCSV?: () => void;
  canExportCSV?: boolean;
  currency?: 'USD' | 'IQD';
  exchangeRate?: number;
  roundingStep?: number;
  isCycleLocked?: boolean;
}

export function PayrollReportModal({
  summary,
  isOpen,
  onClose,
  onExportCSV,
  canExportCSV = false,
  currency = 'USD',
  exchangeRate = 152000,
  roundingStep = 250,
  isCycleLocked = true,
}: PayrollReportModalProps) {
  const [activeTab, setActiveTab] = useState<'roster' | 'departments'>('roster');

  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const isUsd = currency === 'USD';
  const formattedRate = exchangeRate.toLocaleString('en-US');

  const printDate = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }, []);

  const cycleStatus = isCycleLocked ? 'Locked / Ready for Disbursal' : 'Active / Ready for Disbursal';
  const cycleName = summary.cycleName || summary.activeCycleLabel || 'Current Payroll Cycle';

  // Total summary calculations
  const totalSplit = useMemo(() => {
    return formatSplitCashPayout(summary.totalPayrollUSD, currency, exchangeRate, roundingStep);
  }, [summary.totalPayrollUSD, currency, exchangeRate, roundingStep]);

  // Tab 1: Collect, group, and sort teachers by Department (sorted alphabetically by Dept, then by Teacher Name)
  const departmentGroups: DepartmentRosterGroup[] = useMemo(() => {
    const groups: DepartmentRosterGroup[] = [];
    const sortedDepts = [...summary.departments].sort((a, b) => a.name.localeCompare(b.name));

    sortedDepts.forEach((dept) => {
      const activeRows = dept.rows.filter((r) => r.billedHours > 0);
      if (activeRows.length === 0) return;

      const sortedTeachers = [...activeRows].sort((a, b) => a.name.localeCompare(b.name));

      const teachers: DepartmentTeacherRow[] = sortedTeachers.map((r, idx) => {
        const split = formatSplitCashPayout(r.calculatedGross, currency, exchangeRate, roundingStep);
        const amountStr = isUsd ? `${split.exactUSDFormatted} USD` : split.formattedDisplay;
        const cashSplitStr = isUsd && (split.isSplit || split.isOnlyIQD) ? split.formattedDisplay : '';

        return {
          index: idx + 1,
          name: r.name,
          academicTitle: r.academicRank || 'Lecturer',
          hours: r.billedHours,
          amountFormatted: amountStr,
          cashSplitFormatted: cashSplitStr,
          priorCycleLabels: r.priorCycleLabels,
        };
      });

      const deptTotalHours = teachers.reduce((sum, t) => sum + t.hours, 0);
      const deptGross = sortedTeachers.reduce((sum, r) => sum + r.calculatedGross, 0);
      const deptSplit = formatSplitCashPayout(deptGross, currency, exchangeRate, roundingStep);
      const subtotalAmountFormatted = isUsd ? `${deptSplit.exactUSDFormatted} USD` : deptSplit.formattedDisplay;
      const subtotalCashSplitFormatted =
        isUsd && (deptSplit.isSplit || deptSplit.isOnlyIQD) ? deptSplit.formattedDisplay : '';

      groups.push({
        departmentId: dept.id,
        departmentName: dept.name,
        facultyCount: teachers.length,
        totalHours: deptTotalHours,
        subtotalAmountFormatted,
        subtotalCashSplitFormatted,
        teachers,
      });
    });

    return groups;
  }, [summary.departments, currency, exchangeRate, roundingStep, isUsd]);

  const totalTeachersCount = useMemo(() => {
    return departmentGroups.reduce((acc, g) => acc + g.teachers.length, 0);
  }, [departmentGroups]);

  // Tab 2: Department summary rows
  const departmentSummaryRows: DepartmentSummaryRow[] = useMemo(() => {
    const sortedDepts = [...summary.departments].sort((a, b) => a.name.localeCompare(b.name));
    return sortedDepts.map((d, idx) => {
      const deptSplit = formatSplitCashPayout(d.subtotalGross, currency, exchangeRate, roundingStep);
      return {
        index: idx + 1,
        departmentName: d.name,
        facultyCount: d.facultyCount,
        hours: d.totalDeptHours,
        subtotalFormatted: isUsd ? `${deptSplit.exactUSDFormatted} USD` : deptSplit.formattedDisplay,
        cashSplitFormatted: isUsd && (deptSplit.isSplit || deptSplit.isOnlyIQD) ? deptSplit.formattedDisplay : '',
      };
    });
  }, [summary.departments, currency, exchangeRate, roundingStep, isUsd]);

  if (!isOpen) return null;

  // Print handler: Opens dedicated A4 standalone print window based on active tab
  const handlePrint = () => {
    if (activeTab === 'roster') {
      printDepartmentRosterWindow({
        cycleName,
        cycleStatus,
        exchangeRate,
        currency,
        printDate,
        departmentGroups,
        grandTotalTeachers: totalTeachersCount,
        grandTotalHours: summary.totalExtraHoursBilled,
        grandTotalAmountFormatted: isUsd ? `${totalSplit.exactUSDFormatted} USD` : totalSplit.formattedDisplay,
        grandTotalCashSplitFormatted:
          isUsd && (totalSplit.isSplit || totalSplit.isOnlyIQD) ? totalSplit.formattedDisplay : '',
      });
    } else {
      printDepartmentSummaryWindow({
        cycleName,
        cycleStatus,
        exchangeRate,
        currency,
        printDate,
        departments: departmentSummaryRows,
        totalFacultyCount: summary.eligibleTeachersCount,
        totalHours: summary.totalExtraHoursBilled,
        totalAmountFormatted: isUsd ? `${totalSplit.exactUSDFormatted} USD` : totalSplit.formattedDisplay,
        totalCashSplitFormatted:
          isUsd && (totalSplit.isSplit || totalSplit.isOnlyIQD) ? totalSplit.formattedDisplay : '',
      });
    }
  };

  // Dedicated CSV export handler based on active tab (calls onExportCSV alone when provided to avoid double download)
  const handleExportCSVInternal = () => {
    if (!canExportCSV) return;
    if (onExportCSV) {
      onExportCSV();
      return;
    }

    const cleanCycleName = cycleName.replace(/[^a-zA-Z0-9_-]/g, '_');

    if (activeTab === 'roster') {
      const headers = [
        'DEPARTMENT',
        '#',
        'FACULTY MEMBER',
        'ACADEMIC TITLE',
        'APPROVED HOURS (HRS)',
        isUsd ? 'NET PAYABLE AMOUNT (USD)' : 'NET PAYABLE AMOUNT (IQD)',
        'PHYSICAL CASH SPLIT ($100 BILLS + IQD)',
        'DATE RECEIVED',
        'RECIPIENT SIGNATURE',
      ];

      const csvRows: (string | number)[][] = [];
      departmentGroups.forEach((group) => {
        group.teachers.forEach((t) => {
          csvRows.push([
            `"${group.departmentName.replace(/"/g, '""')}"`,
            t.index,
            `"${t.name.replace(/"/g, '""')}"`,
            `"${t.academicTitle.replace(/"/g, '""')}"`,
            t.hours.toFixed(1),
            `"${t.amountFormatted}"`,
            `"${t.cashSplitFormatted || '—'}"`,
            '""',
            '""',
          ]);
        });
      });

      const csvContent = [headers.join(','), ...csvRows.map((r) => r.join(','))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `TIU_Departmental_Cash_Disbursal_Rosters_${cleanCycleName}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } else {
      const headers = [
        '#',
        'DEPARTMENT / ACADEMIC UNIT',
        'ELIGIBLE FACULTY COUNT',
        'APPROVED HOURS (HRS)',
        isUsd ? 'TOTAL GROSS AMOUNT (USD)' : 'TOTAL GROSS AMOUNT (IQD)',
        'PHYSICAL CASH ENVELOPE SPLIT',
      ];

      const csvRows = departmentSummaryRows.map((d) => [
        d.index,
        `"${d.departmentName.replace(/"/g, '""')}"`,
        d.facultyCount,
        d.hours.toFixed(1),
        `"${d.subtotalFormatted}"`,
        `"${d.cashSplitFormatted || '—'}"`,
      ]);

      const csvContent = [headers.join(','), ...csvRows.map((r) => r.join(','))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `TIU_Departmental_Payroll_Summary_${cleanCycleName}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-5xl max-h-[92vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Modal Top Toolbar with 2-Tab Mode Switcher */}
        <div className="shrink-0 p-3 px-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/80">
          {/* Segmented Mode Selector Switcher */}
          <div className="flex items-center p-1 rounded-xl bg-slate-200/80 border border-slate-300/70 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('roster')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                activeTab === 'roster'
                  ? 'bg-white text-[#540225] shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-[#540225]" />
              <span>Cash Disbursal Sign-Off Roster</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('departments')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                activeTab === 'departments'
                  ? 'bg-white text-[#540225] shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5 text-slate-700" />
              <span>Departmental Executive Summary</span>
            </button>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer shadow-2xs"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              <span>Print / Save PDF</span>
            </button>

            {canExportCSV && (
              <button
                type="button"
                onClick={handleExportCSVInternal}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer shadow-2xs"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>Export CSV</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/50 transition-colors cursor-pointer ml-1"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2. Scrollable Document Body */}
        <div className="p-6 sm:p-8 space-y-6 overflow-y-auto flex-1 bg-white text-slate-800">
          {/* Institutional Letterhead Header */}
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b-2 border-[#540225] pb-5">
            <div className="flex items-center gap-3.5">
              <img
                src="/tiu-logo.png"
                onError={(e) => {
                  (e.target as HTMLImageElement).src =
                    'https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w';
                }}
                alt="TIU Crest"
                className="w-12 h-12 object-contain"
              />
              <div>
                <h1 className="font-headline font-extrabold text-base text-[#540225] tracking-tight leading-tight">
                  TISHK INTERNATIONAL UNIVERSITY – SULAIMANI
                </h1>
                <p className="text-xs font-bold text-slate-800 mt-0.5">
                  {activeTab === 'roster'
                    ? 'Directorate of Finance & Accounting • Extra Hours Cash Disbursal & Signature Roster'
                    : 'Directorate of Finance & Human Resource Administration • Sulaimani Campus'}
                </p>
                <p className="text-[11px] text-slate-500 font-medium">
                  {activeTab === 'roster'
                    ? 'Official Physical Cash Disbursal & Faculty Acknowledgment Record (In-Person Settlement)'
                    : 'Departmental Extra Hours & Remuneration Summary (Executive Disbursal Overview)'}
                </p>
              </div>
            </div>

            {/* Right-Side Official Metadata Card */}
            <div className="border border-slate-300 bg-slate-50/80 rounded-xl p-3 text-xs min-w-[220px] flex flex-col gap-1 shadow-2xs">
              <div className="flex justify-between gap-3">
                <span className="text-[10px] uppercase font-bold text-slate-400">Billing Cycle:</span>
                <span className="font-bold text-slate-900">{cycleName}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[10px] uppercase font-bold text-slate-400">Cycle Status:</span>
                <span className="font-bold text-emerald-700">{cycleStatus}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[10px] uppercase font-bold text-slate-400">Exchange Rate:</span>
                <span className="font-semibold text-slate-800">{formattedRate} IQD / $100</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[10px] uppercase font-bold text-slate-400">Date Printed:</span>
                <span className="font-medium text-slate-700">{printDate}</span>
              </div>
            </div>
          </div>

          {/* TAB 1 CONTENT: Continuous Cash Disbursal Sign-Off Rosters across Departments */}
          {activeTab === 'roster' && (
            <div className="space-y-4 animate-in fade-in duration-150">
              {departmentGroups.length === 0 ? (
                <div className="py-14 text-center text-slate-400 italic border border-slate-200 rounded-xl bg-slate-50">
                  No approved faculty timesheets found for this cycle.
                </div>
              ) : (
                <>
                  {/* Continuous Department Tables (No filter bar, no page breaks, no repeated signatures) */}
                  <div className="space-y-4">
                    {departmentGroups.map((group) => (
                      <div
                        key={group.departmentId}
                        className="rounded-xl overflow-hidden border border-slate-300 shadow-2xs bg-white"
                      >
                        {/* Department Banner Bar */}
                        <div className="bg-[#540225] text-white px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                          <div className="font-extrabold text-xs tracking-wider uppercase">
                            DEPARTMENT: {group.departmentName}
                          </div>
                          <div className="text-[11px] flex items-center gap-2 text-pink-100 font-medium">
                            <span>
                              Faculty Beneficiaries: <strong className="text-white">{group.teachers.length}</strong>
                            </span>
                            <span>•</span>
                            <span>
                              Department Subtotal: <strong className="text-white">{group.subtotalAmountFormatted}</strong>{' '}
                              {group.subtotalCashSplitFormatted && (
                                <span className="text-amber-200 ml-1">({group.subtotalCashSplitFormatted})</span>
                              )}
                            </span>
                          </div>
                        </div>

                        {/* Department Table */}
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-300 uppercase text-[10px] tracking-wider">
                              <th className="py-2.5 px-3 w-10 text-center border-r border-slate-200">#</th>
                              <th className="py-2.5 px-4 w-[28%] border-r border-slate-200">
                                Faculty Member &amp; Title
                              </th>
                              <th className="py-2.5 px-3 w-[12%] text-center border-r border-slate-200">
                                Approved Hours
                              </th>
                              <th className="py-2.5 px-4 w-[20%] text-right border-r border-slate-200">
                                Net Payable Amount
                              </th>
                              <th className="py-2.5 px-4 w-[18%] text-center border-r border-slate-200">
                                Date Received
                              </th>
                              <th className="py-2.5 px-4 w-[22%] text-center">Recipient Signature</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 text-slate-800">
                            {group.teachers.map((t) => (
                              <tr key={t.index} className="h-11 hover:bg-slate-50/80 transition-colors">
                                <td className="py-2 px-3 text-center font-bold text-slate-500 border-r border-slate-200">
                                  {t.index}
                                </td>
                                <td className="py-2 px-4 border-r border-slate-200">
                                  <div className="font-bold text-slate-900">{t.name}</div>
                                  <div className="text-[10px] text-slate-500">{t.academicTitle}</div>
                                  {t.priorCycleLabels && t.priorCycleLabels.length > 0 && (
                                    <span className="inline-flex items-center w-fit mt-1 text-[9.5px] font-medium text-slate-600 bg-slate-100 border border-slate-200/80 rounded px-1.5 py-0.5 leading-tight">
                                      Includes prior-cycle hours
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-center font-bold text-[#721c3b] border-r border-slate-200">
                                  {t.hours.toFixed(1)} hrs
                                </td>
                                <td className="py-2 px-4 text-right border-r border-slate-200">
                                  <div className="font-extrabold text-[#540225]">{t.amountFormatted}</div>
                                  {t.cashSplitFormatted && (
                                    <div className="text-[10px] text-amber-800 font-semibold">
                                      ({t.cashSplitFormatted})
                                    </div>
                                  )}
                                </td>
                                {/* 100% Blank White Cell for In-Person Handwritten Date Entry */}
                                <td className="py-2 px-4 bg-white border-r border-slate-200 min-w-[115px]" />
                                {/* 100% Blank White Cell for Physical Pen Signature */}
                                <td className="py-2 px-4 bg-white min-w-[185px] h-[46px]" />
                              </tr>
                            ))}
                          </tbody>
                          <tfoot className="bg-slate-50 font-bold border-t-2 border-slate-300 text-xs">
                            <tr>
                              <td className="py-2.5 px-3 text-center text-slate-500 border-r border-slate-200">–</td>
                              <td className="py-2.5 px-4 text-slate-900 font-extrabold border-r border-slate-200">
                                Department Subtotal ({group.teachers.length} Faculty Members)
                              </td>
                              <td className="py-2.5 px-3 text-center text-[#721c3b] font-extrabold border-r border-slate-200">
                                {group.totalHours.toFixed(1)} hrs
                              </td>
                              <td className="py-2.5 px-4 text-right border-r border-slate-200">
                                <div className="text-xs font-extrabold text-[#540225]">
                                  {group.subtotalAmountFormatted}
                                </div>
                                {group.subtotalCashSplitFormatted && (
                                  <div className="text-[10px] text-amber-800 font-semibold">
                                    ({group.subtotalCashSplitFormatted})
                                  </div>
                                )}
                              </td>
                              <td colSpan={2} className="py-2.5 px-4 text-center text-[10px] text-slate-500 italic">
                                Confirmed Treasury Cash Envelope Release
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    ))}
                  </div>

                  {/* ONE Single University Grand Total Summary Bar at the end */}
                  <div className="bg-slate-100 border-1.5 border-[#540225] rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-2xs mt-4">
                    <div className="font-extrabold text-xs uppercase tracking-wider text-[#540225]">
                      University Grand Total (All Departments)
                    </div>
                    <div className="text-xs flex flex-wrap items-center gap-2 font-medium text-slate-700">
                      <span>
                        Departments: <strong className="text-slate-900">{departmentGroups.length} Units</strong>
                      </span>
                      <span>•</span>
                      <span>
                        Faculty Beneficiaries:{' '}
                        <strong className="text-slate-900">{totalTeachersCount} Members</strong>
                      </span>
                      <span>•</span>
                      <span>
                        Approved Hours:{' '}
                        <strong className="text-[#721c3b] font-bold">
                          {summary.totalExtraHoursBilled.toFixed(1)} hrs
                        </strong>
                      </span>
                      <span>•</span>
                      <span>
                        Total Disbursal:{' '}
                        <strong className="text-[#540225] font-extrabold">
                          {isUsd ? `${totalSplit.exactUSDFormatted} USD` : totalSplit.formattedDisplay}
                        </strong>
                        {isUsd && (totalSplit.isSplit || totalSplit.isOnlyIQD) && (
                          <span className="text-amber-800 font-semibold ml-1">({totalSplit.formattedDisplay})</span>
                        )}
                      </span>
                    </div>
                  </div>

                  {/* ONE Single Official Cash Disbursal Authorization 3-Column Block at the very bottom */}
                  <div className="pt-2 border-t border-slate-200">
                    <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block mb-2.5">
                      Official Cash Disbursal Authorization &amp; Clearance
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-300 text-xs">
                      <div className="space-y-1">
                        <span className="text-[9.5px] uppercase font-bold text-slate-600 block">
                          Prepared By (Payroll Accountant)
                        </span>
                        <div className="h-7 border-b border-slate-400 mt-2" />
                        <p className="text-[10px] text-slate-500 font-medium pt-1">Accountant • University Treasury</p>
                        <p className="text-[9.5px] text-slate-400">Date: ______ / ______ / 2026</p>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[9.5px] uppercase font-bold text-slate-600 block">
                          Verified By (Academic Coordinator)
                        </span>
                        <div className="h-7 border-b border-slate-400 mt-2" />
                        <p className="text-[10px] text-slate-500 font-medium pt-1">Central Academic Affairs &amp; Admin</p>
                        <p className="text-[9.5px] text-slate-400">Date: ______ / ______ / 2026</p>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[9.5px] uppercase font-bold text-slate-600 block">
                          Approved By (Director of Finance)
                        </span>
                        <div className="h-7 border-b border-slate-400 mt-2" />
                        <p className="text-[10px] text-slate-500 font-medium pt-1">Directorate of Finance &amp; Accounting</p>
                        <p className="text-[9.5px] text-slate-400">Date: ______ / ______ / 2026</p>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2 CONTENT: Departmental Executive Summary */}
          {activeTab === 'departments' && (
            <div className="space-y-5 animate-in fade-in duration-150">
              {/* Formal 4-Card Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                    Total Extra Hours Billed
                  </span>
                  <div className="font-headline font-extrabold text-lg text-slate-900 mt-0.5">
                    {summary.totalExtraHoursBilled.toFixed(1)} hrs
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {summary.hoursBreakdownFT} FT / {summary.hoursBreakdownPT} PT
                  </span>
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                    Total Gross Disbursal
                  </span>
                  <div className="font-headline font-extrabold text-lg text-[#540225] mt-0.5">
                    {isUsd ? `${totalSplit.exactUSDFormatted} USD` : totalSplit.formattedDisplay}
                  </div>
                  {isUsd && (totalSplit.isSplit || totalSplit.isOnlyIQD) && (
                    <span className="text-[10px] text-amber-800 font-semibold block">
                      ({totalSplit.formattedDisplay})
                    </span>
                  )}
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                    Eligible Faculty Members
                  </span>
                  <div className="font-headline font-extrabold text-lg text-slate-900 mt-0.5">
                    {summary.eligibleTeachersCount} Teachers
                  </div>
                  <span className="text-[10px] text-slate-500">Across All Departments</span>
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                    Academic Departments
                  </span>
                  <div className="font-headline font-extrabold text-lg text-slate-900 mt-0.5">
                    {departmentSummaryRows.length} Units
                  </div>
                  <span className="text-[10px] text-slate-500">Departmental Allocations</span>
                </div>
              </div>

              {/* Department Breakdown Table */}
              <div className="space-y-2">
                <h3 className="font-headline font-bold text-xs uppercase tracking-wider text-slate-600">
                  Official Departmental Extra Hours Remuneration Summary
                </h3>

                <div className="border border-slate-300 rounded-xl overflow-hidden shadow-2xs">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800 font-bold border-b border-slate-300 uppercase text-[10px] tracking-wider">
                        <th className="py-2.5 px-3 w-10 text-center border-r border-slate-200">#</th>
                        <th className="py-2.5 px-4 w-[30%] border-r border-slate-200">Department / Academic Unit</th>
                        <th className="py-2.5 px-3 w-[14%] text-center border-r border-slate-200">
                          Eligible Faculty Count
                        </th>
                        <th className="py-2.5 px-3 w-[14%] text-center border-r border-slate-200">
                          Total Approved Hours
                        </th>
                        <th className="py-2.5 px-4 w-[21%] text-right border-r border-slate-200">
                          Gross Payable Amount
                        </th>
                        <th className="py-2.5 px-4 w-[21%] text-right">Physical Cash Breakdown ($100 Bills + IQD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-slate-800">
                      {departmentSummaryRows.map((d) => (
                        <tr key={d.index} className="h-10 hover:bg-slate-50/80 transition-colors">
                          <td className="py-2 px-3 text-center font-bold text-slate-500 border-r border-slate-200">
                            {d.index}
                          </td>
                          <td className="py-2 px-4 font-bold text-slate-900 border-r border-slate-200">
                            {d.departmentName}
                          </td>
                          <td className="py-2 px-3 text-center font-medium text-slate-700 border-r border-slate-200">
                            {d.facultyCount}
                          </td>
                          <td className="py-2 px-3 text-center font-bold text-[#721c3b] border-r border-slate-200">
                            {d.hours.toFixed(1)} hrs
                          </td>
                          <td className="py-2 px-4 text-right font-extrabold text-[#540225] border-r border-slate-200">
                            {d.subtotalFormatted}
                          </td>
                          <td className="py-2 px-4 text-right font-semibold text-amber-900 text-[11px]">
                            {d.cashSplitFormatted || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 font-bold border-t-2 border-slate-300 text-xs">
                      <tr>
                        <td className="py-3 px-3 text-center text-slate-500 border-r border-slate-200">–</td>
                        <td className="py-3 px-4 text-slate-800 border-r border-slate-200">
                          Total University Disbursal
                        </td>
                        <td className="py-3 px-3 text-center text-slate-900 border-r border-slate-200">
                          {summary.eligibleTeachersCount}
                        </td>
                        <td className="py-3 px-3 text-center text-[#721c3b] font-extrabold border-r border-slate-200">
                          {summary.totalExtraHoursBilled.toFixed(1)} hrs
                        </td>
                        <td className="py-3 px-4 text-right text-[#540225] text-sm font-extrabold border-r border-slate-200">
                          {isUsd ? `${totalSplit.exactUSDFormatted} USD` : totalSplit.formattedDisplay}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-amber-900 text-[11px]">
                          {isUsd && (totalSplit.isSplit || totalSplit.isOnlyIQD) ? totalSplit.formattedDisplay : '—'}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* 3-Column Formal Accounting Clearance Block for Executive Summary */}
              <div className="pt-2 border-t border-slate-200">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block mb-2.5">
                  Official Institutional Clearance &amp; Authorization
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-300 text-xs">
                  <div className="space-y-1">
                    <span className="text-[9.5px] uppercase font-bold text-slate-600 block">
                      Prepared By (Payroll Accountant)
                    </span>
                    <div className="h-7 border-b border-slate-400 mt-2" />
                    <p className="text-[10px] text-slate-500 font-medium pt-1">Accountant • University Treasury</p>
                    <p className="text-[9.5px] text-slate-400">Date: ______ / ______ / 2026</p>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[9.5px] uppercase font-bold text-slate-600 block">
                      Verified By (Academic Coordinator)
                    </span>
                    <div className="h-7 border-b border-slate-400 mt-2" />
                    <p className="text-[10px] text-slate-500 font-medium pt-1">Central Academic Affairs &amp; Admin</p>
                    <p className="text-[9.5px] text-slate-400">Date: ______ / ______ / 2026</p>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[9.5px] uppercase font-bold text-slate-600 block">
                      Approved By (Director of Finance)
                    </span>
                    <div className="h-7 border-b border-slate-400 mt-2" />
                    <p className="text-[10px] text-slate-500 font-medium pt-1">Directorate of Finance &amp; Accounting</p>
                    <p className="text-[9.5px] text-slate-400">Date: ______ / ______ / 2026</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 3. Pinned Bottom Modal Footer */}
        <div className="shrink-0 p-3 px-5 border-t border-slate-200 flex items-center justify-between bg-slate-50/80">
          <span className="text-[11px] text-slate-500 font-medium">
            Format: A4 Portrait Formal Accounting Instrument • Ready for Physical Signature
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
            >
              Close Preview
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm hover:shadow cursor-pointer flex items-center gap-2"
            >
              <Printer className="w-4 h-4" />
              <span>Print Report (PDF)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
