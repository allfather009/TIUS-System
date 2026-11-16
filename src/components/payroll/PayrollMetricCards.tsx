'use client';

import React from 'react';
import { Clock, Banknote } from 'lucide-react';
import { PayrollDisbursalSummary } from '@/types/payroll';
import { getIqdPerUsd, formatSplitCashPayout } from '@/lib/utils/currency';

interface PayrollMetricCardsProps {
  summary: PayrollDisbursalSummary;
  currency?: 'USD' | 'IQD';
  exchangeRate?: number;
  roundingStep?: number;
  isArchive?: boolean;
}

export function PayrollMetricCards({ 
  summary, 
  currency = 'USD', 
  exchangeRate = 150000,
  roundingStep = 250,
  isArchive = false,
}: PayrollMetricCardsProps) {
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const split = formatSplitCashPayout(summary.totalPayrollUSD, currency, exchangeRate, roundingStep);
  const formattedIqdOnly = Math.round(summary.totalPayrollUSD).toLocaleString('en-US');

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-5">
      {/* Metric 1: Total Hours */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-100 flex flex-col justify-between hover:shadow-md transition-shadow">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-500">
            {isArchive ? 'Total Disbursed Hours' : 'Total Approved Hours'}
          </span>
          <div className="w-8 h-8 rounded-lg bg-pink-50 flex items-center justify-center text-[#721c3b] border border-pink-100">
            <Clock className="w-4 h-4 text-[#721c3b]" />
          </div>
        </div>

        <div className="my-2 flex items-baseline gap-1.5">
          <span className="font-headline text-3xl font-bold text-[#0b1c30] tracking-tight">
            {summary.totalExtraHoursBilled.toLocaleString('en-US', { minimumFractionDigits: 1 })}
          </span>
          <span className="text-xs font-normal text-slate-400">hrs</span>
        </div>

        <div className="pt-2 border-t border-slate-50 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>
              <strong className="text-slate-700 font-semibold">{summary.hoursBreakdownFT.toLocaleString()}</strong> FT
            </span>
            <span className="text-slate-300">•</span>
            <span>
              <strong className="text-slate-700 font-semibold">{summary.hoursBreakdownPT.toLocaleString()}</strong> PT
            </span>
          </div>
        </div>
      </div>

      {/* Metric 2: Total Payroll / Disbursed Amount */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-100 flex flex-col justify-between hover:shadow-md transition-shadow">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-500">
            {isArchive ? 'Total Disbursed Amount' : 'Total Payroll Amount'}
          </span>
          <div className="w-8 h-8 rounded-lg bg-rose-50 flex items-center justify-center text-rose-700 border border-rose-100">
            <Banknote className="w-4 h-4 text-rose-600" />
          </div>
        </div>

        {currency === 'USD' ? (
          <div className="my-2 flex flex-col">
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="font-headline text-3xl font-bold text-[#0b1c30] tracking-tight">
                {split.exactUSDFormatted}
              </span>
              <span className="text-xs font-bold text-slate-400">USD</span>
            </div>
            {(split.isSplit || split.isOnlyIQD) && (
              <span className="text-xs text-slate-500 font-medium mt-0.5">
                ({split.formattedDisplay})
              </span>
            )}
          </div>
        ) : (
          <div className="my-2 flex items-baseline gap-1.5">
            <span className="font-headline text-3xl font-bold text-[#0b1c30] tracking-tight">
              {formattedIqdOnly}
            </span>
            <span className="text-xs font-bold text-slate-400">IQD</span>
          </div>
        )}

        <div className="pt-2 border-t border-slate-50 flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
            <span className={`w-1.5 h-1.5 rounded-full ${isArchive ? 'bg-indigo-500' : 'bg-emerald-500'}`} />
            {isArchive ? 'Disbursed & Archived (Paid Cash Slips)' : 'Ready for Cash Disbursal'}
          </span>
          <Banknote className="w-3.5 h-3.5 text-slate-400" />
        </div>
      </div>
    </div>
  );
}
