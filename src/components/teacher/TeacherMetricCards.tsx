'use client';

import React from 'react';
import { Clock, CheckCircle2, Banknote } from 'lucide-react';
import { TeacherPortalData } from '@/types/database';
import {
  formatHourlyRate,
  getIqdPerUsd,
  roundUsd,
  roundUpToStepIQD,
} from '@/lib/utils/currency';

interface TeacherMetricCardsProps {
  data: TeacherPortalData;
}

export function TeacherMetricCards({ data }: TeacherMetricCardsProps) {
  const approvedLogs = data.logs.filter((l) => l.status === 'APPROVED');
  const pendingLogs = data.logs.filter(
    (l) => l.status === 'PENDING' || l.status === 'PENDING_HOD_APPROVAL'
  );

  const approvedHours = approvedLogs.reduce((acc, l) => acc + (Number(l.duration) || 0), 0);
  const pendingHours = pendingLogs.reduce((acc, l) => acc + (Number(l.duration) || 0), 0);

  const baseCurrency = data.systemSettings?.base_currency || 'IQD';
  const exchangeRate = data.systemSettings?.exchange_rate || 152000;
  const roundingStep = data.systemSettings?.iqd_cash_rounding_step || 250;
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const isUsd = baseCurrency === 'USD';

  // Exact canonical per-claim gross IQD calculation matching /finance & /hod/workload
  const rawApprovedPayoutIqd = approvedLogs.reduce((acc, log) => {
    const hrs = Number(log.duration) || 0;
    const rateIqd =
      log.lockedRateIqd != null && Number(log.lockedRateIqd) > 0
        ? Math.round(Number(log.lockedRateIqd))
        : Math.round(Number(data.hourlyRate) || 0);
    return acc + Math.round(hrs * rateIqd);
  }, 0);

  const payoutUsd = iqdPerUsd > 0 ? roundUsd(rawApprovedPayoutIqd / iqdPerUsd) : 0;
  const payoutIqd =
    rawApprovedPayoutIqd > 0
      ? isUsd
        ? Math.round(rawApprovedPayoutIqd)
        : roundUpToStepIQD(rawApprovedPayoutIqd, roundingStep)
      : 0;

  const primaryPayoutDisplay = isUsd
    ? `$${payoutUsd.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`
    : `${payoutIqd.toLocaleString('en-US')} IQD`;

  const secondaryPayoutDisplay =
    isUsd && rawApprovedPayoutIqd > 0
      ? `${Math.round(rawApprovedPayoutIqd).toLocaleString('en-US')} IQD`
      : null;

  const formattedRate = formatHourlyRate(data.hourlyRate || 0, baseCurrency, exchangeRate);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
      {/* Card 1: APPROVED EXTRA HOURS */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-100 flex flex-col justify-between space-y-3 hover:shadow-md transition-shadow">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-bold whitespace-nowrap block">
              Approved Extra Hours
            </span>
            <div className="flex items-baseline gap-1.5 pt-1">
              <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] leading-none font-mono tabular-nums">
                {approvedHours.toFixed(1)}
              </span>
              <span className="text-sm text-slate-400 font-normal">hrs</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-700 border border-emerald-100 shrink-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
          </div>
        </div>

        <p className="text-[11px] text-slate-500 font-medium">
          {approvedLogs.length > 0
            ? `${approvedLogs.length} verified claim${approvedLogs.length === 1 ? '' : 's'} for selected cycle`
            : 'No approved hours recorded for this cycle'}
        </p>
      </div>

      {/* Card 2: PENDING REVIEW HOURS */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-100 flex flex-col justify-between space-y-3 hover:shadow-md transition-shadow">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-bold whitespace-nowrap block">
              Pending Review Hours
            </span>
            <div className="flex items-baseline gap-1.5 pt-1">
              <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] leading-none font-mono tabular-nums">
                {pendingHours.toFixed(1)}
              </span>
              <span className="text-sm text-slate-400 font-normal">hrs</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-50 flex items-center justify-center text-slate-600 border border-slate-200/80 shrink-0">
            <Clock className="w-5 h-5 text-slate-500" />
          </div>
        </div>

        <p className="text-[11px] text-slate-500 font-medium">
          {pendingLogs.length > 0
            ? `${pendingLogs.length} request${pendingLogs.length === 1 ? '' : 's'} awaiting Dean / Coordinator review`
            : '0 requests awaiting Dean / Coordinator review'}
        </p>
      </div>

      {/* Card 3: CYCLE PAYOUT */}
      <div className="p-5 rounded-2xl bg-gradient-to-br from-[#540225]/[0.03] to-white shadow-xs border border-[#540225]/15 flex flex-col justify-between space-y-3 hover:shadow-md transition-shadow">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <span className="text-[11px] uppercase tracking-wider text-[#540225]/80 font-bold whitespace-nowrap block">
              Cycle Payout
            </span>
            <div className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] leading-none pt-1 font-mono tabular-nums truncate">
              {primaryPayoutDisplay}
            </div>
            {secondaryPayoutDisplay && (
              <div className="text-[11px] font-mono tabular-nums text-slate-500 font-medium pt-0.5">
                {secondaryPayoutDisplay}
              </div>
            )}
          </div>
          <div className="w-10 h-10 rounded-xl bg-[#540225]/10 flex items-center justify-center text-[#540225] border border-[#540225]/15 shrink-0">
            <Banknote className="w-5 h-5 text-[#540225]" />
          </div>
        </div>

        <p className="text-[11px] text-slate-500 font-medium">
          {rawApprovedPayoutIqd > 0
            ? `Rate: ${formattedRate} • Approved for cycle`
            : `Rate: ${formattedRate} • Based on approved hours`}
        </p>
      </div>
    </div>
  );
}
