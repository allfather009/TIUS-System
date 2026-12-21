'use client';

import React from 'react';
import { X, Printer } from 'lucide-react';
import { TeacherPortalData } from '@/types/database';
import { formatCurrencyAmount, formatHourlyRate, getIqdPerUsd, formatSplitCashPayout } from '@/lib/utils/currency';
import { printTeacherMonthlySlipWindow } from '@/lib/utils/printMonthlySlip';
import { getActiveTIUPayrollCycle, formatPayrollCycleKey } from '@/lib/utils';

interface MonthlySlipModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: TeacherPortalData;
}

export function MonthlySlipModal({ isOpen, onClose, data }: MonthlySlipModalProps) {
  if (!isOpen) return null;

  const baseCurrency = data.systemSettings?.base_currency || 'IQD';
  const exchangeRate = data.systemSettings?.exchange_rate || 150000;
  const roundingStep = data.systemSettings?.iqd_cash_rounding_step || 250;
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const isUsd = baseCurrency === 'USD';

  const fmtHourly = (iqdRate: number) => {
    return formatHourlyRate(iqdRate, baseCurrency, exchangeRate);
  };

  const fmtRate = (iqdAmount: number) => {
    return formatCurrencyAmount(iqdAmount, baseCurrency, exchangeRate);
  };

  // Derive dynamic teacher department
  const teacherDept =
    (typeof data.teacher?.department === 'object' && data.teacher?.department?.name) ||
    (typeof data.teacher?.department === 'string' && data.teacher?.department) ||
    data.logs[0]?.departmentName ||
    'Academic Department';

  const academicTitle = data.teacher.academic_title || 'Lecturer';
  const contractType = data.teacher.employment_type === 'PART_TIME' ? 'Part-Time' : 'Full-Time';

  const rawStaffId = data.teacher.staff_id || data.teacher.id || '4119';
  const userShortId = rawStaffId.replace(/^TIU-?/i, '').replace(/-/g, '').slice(0, 4).toUpperCase();
  const staffId = data.teacher.staff_id || `TIU-${userShortId || '4119'}`;

  const now = new Date();
  const currentYearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const slipReference = `SLIP #TIUS-${currentYearMonth}-${userShortId || '4119'}`;

  // Filter approved deliverables strictly by active settlement payrollCycle
  const fallbackActiveCycle = getActiveTIUPayrollCycle();
  const activeCycleKey =
    data.activeCycleKey || formatPayrollCycleKey(fallbackActiveCycle.startDate, fallbackActiveCycle.endDate);

  const approvedLogs = data.logs.filter((l) => {
    if (l.status !== 'APPROVED') return false;
    if (activeCycleKey && l.payrollCycle) {
      return l.payrollCycle === activeCycleKey;
    }
    return true;
  });
  const totalApprovedHours = approvedLogs.reduce((acc, l) => acc + (Number(l.duration) || 0), 0);
  const hasPriorCycleEntries = approvedLogs.some((l) => Boolean(l.isPriorCycleClass));

  // Canonical per-claim gross IQD calculation matching /finance and /hod/workload
  const totalGrossIqd = approvedLogs.reduce((acc, l) => {
    const hrs = Number(l.duration) || 0;
    const rateIqd =
      l.lockedRateIqd != null && Number(l.lockedRateIqd) > 0
        ? Math.round(Number(l.lockedRateIqd))
        : Math.round(Number(data.hourlyRate) || 0);
    return acc + Math.round(hrs * rateIqd);
  }, 0);
  const split = formatSplitCashPayout(totalGrossIqd, baseCurrency, exchangeRate, roundingStep);

  const handlePrint = () => {
    const items = approvedLogs.map((log) => {
      const rateIqd =
        log.lockedRateIqd != null && Number(log.lockedRateIqd) > 0
          ? Math.round(Number(log.lockedRateIqd))
          : Math.round(Number(data.hourlyRate) || 0);
      const hrs = Number(log.duration) || 0;
      return {
        courseCode: log.courseCode || 'GEN',
        deliverable: log.deliverable || 'Instructional Extra Session',
        date: log.date || 'Active Cycle',
        sessionType: log.sessionType || 'Session Completed',
        hours: hrs,
        hourlyRateFormatted: fmtHourly(rateIqd),
        subtotalFormatted: fmtRate(Math.round(hrs * rateIqd)),
      };
    });

    printTeacherMonthlySlipWindow({
      teacherName: data.teacher.name || 'Faculty Member',
      staffId,
      department: teacherDept,
      academicTitle,
      contractType,
      hourlyRateFormatted: fmtHourly(data.hourlyRate),
      slipNumber: slipReference,
      activeCycleName: data.activeCycleName || 'Active Payroll Cycle',
      printDate: new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }),
      items,
      totalApprovedHours,
      totalGrossFormatted: isUsd ? `${split.exactUSDFormatted} USD` : split.formattedDisplay,
      currency: baseCurrency,
      exchangeRate,
      splitCash: split,
      hasPriorCycleEntries,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Institutional Remuneration Slip
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2. Scrollable Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1 text-slate-800" id="monthly-slip-content">
          {/* Institutional Header */}
          <div className="flex items-start justify-between border-b-2 border-[#540225] pb-5">
            <div className="flex items-center gap-3">
              <img
                src="/tiu-logo.png"
                onError={(e) => {
                  (e.target as HTMLImageElement).src =
                    'https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w';
                }}
                alt="TIU Logo"
                className="w-12 h-12 object-contain"
              />
              <div>
                <h2 className="font-headline font-extrabold text-base text-[#540225] leading-tight">
                  Tishk International University - Sulaimani
                </h2>
                <p className="text-xs text-slate-600 font-semibold mt-0.5">
                  Official Extra Hours Remuneration Statement
                </p>
                <p className="text-[11px] text-slate-400 font-medium">
                  Directorate of Finance &amp; Academic Affairs • Monthly Payroll Disbursal Slip
                </p>
              </div>
            </div>
            <div className="text-right flex flex-col items-end">
              <div className="text-xs font-mono font-bold text-slate-700">{slipReference}</div>
              <div className="text-[10px] text-amber-800 font-semibold mt-0.5">
                {data.activeCycleName || 'Active Payroll Cycle'}
              </div>
            </div>
          </div>

          {/* Faculty Info Card - Dynamic 4-Column Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Faculty Member</span>
              <p className="font-bold text-slate-900 mt-0.5">{data.teacher.name || 'Faculty Member'}</p>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Academic Title</span>
              <p className="font-semibold text-slate-800 mt-0.5">{academicTitle}</p>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Department</span>
              <p className="font-semibold text-slate-800 mt-0.5">{teacherDept}</p>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Contract &amp; Rate</span>
              <p className="font-semibold text-slate-800 mt-0.5">
                {contractType} ({fmtHourly(data.hourlyRate)})
              </p>
            </div>
          </div>

          {/* Deliverables & Course Distribution Table */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Deliverables &amp; Course Distribution
            </h4>
            <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#eff4ff] text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="p-2.5">Course Code &amp; Deliverable</th>
                    <th className="p-2.5">Date / Session Breakdown</th>
                    <th className="p-2.5 text-center">Approved Hours</th>
                    <th className="p-2.5 text-right">Hourly Rate</th>
                    <th className="p-2.5 text-right">Calculated Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {approvedLogs.length > 0 ? (
                    approvedLogs.map((log, idx) => {
                      const claimRateIqd =
                        log.lockedRateIqd != null && Number(log.lockedRateIqd) > 0
                          ? Math.round(Number(log.lockedRateIqd))
                          : Math.round(Number(data.hourlyRate) || 0);
                      return (
                      <tr key={log.id || idx} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-2.5">
                          <span className="font-bold text-slate-900">{log.courseCode}</span>
                          <div className="text-[11px] text-slate-500 font-normal">{log.deliverable}</div>
                        </td>
                        <td className="p-2.5">
                          <span className="text-slate-700 font-medium">{log.date}</span>
                          <div className="text-[11px] text-slate-400">{log.sessionType}</div>
                        </td>
                        <td className="p-2.5 text-center font-bold text-[#721c3b] whitespace-nowrap">
                          {log.duration.toFixed(1)} hrs
                        </td>
                        <td className="p-2.5 text-right text-slate-600 whitespace-nowrap">
                          {fmtHourly(claimRateIqd)}
                        </td>
                        <td className="p-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                          {fmtRate(Math.round(log.duration * claimRateIqd))}
                        </td>
                      </tr>
                      );
                    })
                  ) : data.courseBreakdown.length > 0 ? (
                    data.courseBreakdown.map((item, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-2.5">
                          <span className="font-bold text-slate-900">{item.code || item.name}</span>
                          <div className="text-[11px] text-slate-500 font-normal">Instructional Extra Session</div>
                        </td>
                        <td className="p-2.5">
                          <span className="text-slate-700 font-medium">Active Cycle Claims</span>
                          <div className="text-[11px] text-slate-400">Teaching Session</div>
                        </td>
                        <td className="p-2.5 text-center font-bold text-[#721c3b] whitespace-nowrap">
                          {item.hours.toFixed(1)} hrs
                        </td>
                        <td className="p-2.5 text-right text-slate-600 whitespace-nowrap">
                          {fmtHourly(data.hourlyRate)}
                        </td>
                        <td className="p-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                          {fmtRate(item.hours * data.hourlyRate)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-400 italic">
                        No approved extra hours claims found for the active cycle.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="bg-slate-50 font-bold border-t-2 border-slate-200 text-xs">
                  <tr>
                    <td colSpan={2} className="p-2.5 text-slate-700">
                      Total Approved Deliverables
                    </td>
                    <td className="p-2.5 text-center text-[#721c3b] font-extrabold whitespace-nowrap">
                      {totalApprovedHours.toFixed(1)} hrs
                    </td>
                    <td className="p-2.5 text-right text-slate-500 font-medium whitespace-nowrap">
                      Gross Remuneration
                    </td>
                    <td className="p-2.5 text-right whitespace-nowrap">
                      <div className="flex flex-col items-end">
                        <span className="text-base text-[#540225] font-extrabold">
                          {isUsd ? `${split.exactUSDFormatted} USD` : split.formattedDisplay}
                        </span>
                        {isUsd && (split.isSplit || split.isOnlyIQD) && (
                          <span className="text-[11px] text-amber-800 font-semibold">
                            ({split.formattedDisplay})
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {hasPriorCycleEntries && (
              <div className="border-t border-slate-200 pt-2 mt-2 text-[10px] text-slate-600 tracking-tight">
                Note: Includes prior-cycle approved hours.
              </div>
            )}
          </div>

          {/* Treasury Cash Disbursal Policy Callout Box (Full Width) */}
          <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-200 text-xs shadow-2xs space-y-1">
            <span className="font-bold text-[#78350f] uppercase tracking-wide text-[10.5px] block">
              Treasury Cash Disbursal Policy
            </span>
            <p className="text-[11px] text-amber-900 leading-relaxed font-medium">
              {isUsd
                ? `Disbursed via University Finance Office at the official university exchange rate of ${exchangeRate.toLocaleString('en-US')} IQD per $100 USD (${iqdPerUsd.toLocaleString('en-US')} IQD / $1 USD). Amounts in multiples of $100 are paid in USD banknotes, and any sub-$100 balance is paid in Iraqi Dinar (IQD).`
                : 'Disbursed via University Finance Office denominated strictly in Iraqi Dinar (IQD).'}
            </p>
          </div>
        </div>

        {/* 3. Pinned Bottom Footer Actions */}
        <div className="shrink-0 px-5 py-3 border-t border-slate-100 flex items-center justify-end gap-2.5 bg-slate-50/50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white transition-colors cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm hover:shadow cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Print / Save PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
