'use client';

import React, { useState, useMemo } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  AlertTriangle,
  Clock,
  BookOpen,
  CalendarRange,
} from 'lucide-react';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { useTableSort, SortComparatorsMap } from '@/hooks/useTableSort';
import {
  FacultyWorkloadRow,
  formatOverageHours,
} from '@/lib/utils/workloadMatrix';
import type { TIUWeekBucket } from '@/lib/utils';
import {
  formatCurrencyAmount,
  formatHourlyRate,
} from '@/lib/utils/currency';

type WorkloadSortKey =
  | 'name'
  | 'weeklyCap'
  | 'cycleTotal'
  | 'cyclePay'
  | 'week_0'
  | 'week_1'
  | 'week_2'
  | 'week_3'
  | 'week_4'
  | 'week_5';

interface WeeklyWorkloadMatrixTableProps {
  rows: FacultyWorkloadRow[];
  weeks: Array<TIUWeekBucket & { shortRangeLabel: string }>;
  isClosedCycle: boolean;
  isCycleLocked?: boolean;
  onQuickSubmit?: (faculty: FacultyWorkloadRow) => void;
  defaultExpandedTeacherIds?: string[];
  currency?: 'USD' | 'IQD';
  exchangeRate?: number;
}

export function WeeklyWorkloadMatrixTable({
  rows,
  weeks,
  isClosedCycle,
  isCycleLocked = false,
  onQuickSubmit,
  defaultExpandedTeacherIds = [],
  currency = 'IQD',
  exchangeRate = 152000,
}: WeeklyWorkloadMatrixTableProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(defaultExpandedTeacherIds)
  );

  const toggleExpand = (teacherId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(teacherId)) next.delete(teacherId);
      else next.add(teacherId);
      return next;
    });
  };

  const comparators = useMemo<SortComparatorsMap<FacultyWorkloadRow, WorkloadSortKey>>(
    () => ({
      name: {
        accessor: (r) => r.name,
        type: 'string',
      },
      weeklyCap: {
        accessor: (r) => r.weeklyCap,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      cycleTotal: {
        accessor: (r) => r.cycleTotalHours,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      cyclePay: {
        accessor: (r) => r.cyclePay,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      week_0: {
        accessor: (r) => r.weeks[0]?.totalHours ?? 0,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      week_1: {
        accessor: (r) => r.weeks[1]?.totalHours ?? 0,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      week_2: {
        accessor: (r) => r.weeks[2]?.totalHours ?? 0,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      week_3: {
        accessor: (r) => r.weeks[3]?.totalHours ?? 0,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      week_4: {
        accessor: (r) => r.weeks[4]?.totalHours ?? 0,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
      week_5: {
        accessor: (r) => r.weeks[5]?.totalHours ?? 0,
        tieBreaker: (r) => r.name,
        tieBreakerDirection: 'asc',
        tieBreakerType: 'string',
        type: 'number',
      },
    }),
    []
  );

  // Default sort: CYCLE TOTAL descending (High -> Low), ties broken by Faculty Name A -> Z
  const defaultSort = useMemo(
    () => ({ key: 'cycleTotal' as const, direction: 'desc' as const }),
    []
  );

  const {
    sortedData: sortedRows,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: rows,
    defaultSort,
    comparators,
  });

  // Footer totals summed strictly across the currently displayed (filtered) faculty rows
  const footerTotals = useMemo(() => {
    const perWeek = weeks.map((_, idx) => {
      const total = sortedRows.reduce(
        (sum, r) => sum + (r.weeks[idx]?.totalHours || 0),
        0
      );
      const pending = sortedRows.reduce(
        (sum, r) => sum + (r.weeks[idx]?.pendingHours || 0),
        0
      );
      const pay = sortedRows.reduce(
        (sum, r) => sum + (r.weeks[idx]?.weekPay || 0),
        0
      );
      return {
        total: Math.round(total * 10) / 10,
        pending: Math.round(pending * 10) / 10,
        pay: Math.round(pay),
      };
    });
    const cycleTotal = Math.round(
      sortedRows.reduce((sum, r) => sum + r.cycleTotalHours, 0) * 10
    ) / 10;
    const cyclePending = Math.round(
      sortedRows.reduce((sum, r) => sum + r.cyclePendingHours, 0) * 10
    ) / 10;
    const cyclePay = Math.round(
      sortedRows.reduce((sum, r) => sum + r.cyclePay, 0)
    );
    const totalOverCap = Math.round(
      sortedRows.reduce((sum, r) => sum + r.totalOverCapHours, 0) * 10
    ) / 10;

    return { perWeek, cycleTotal, cyclePending, cyclePay, totalOverCap };
  }, [sortedRows, weeks]);

  const fmtCompactRate = (rateIqd: number) =>
    formatHourlyRate(rateIqd, currency, exchangeRate).replace(' / hr', '/hr');
  const fmtPay = (amountIqd: number) =>
    formatCurrencyAmount(amountIqd, currency, exchangeRate);
  const fmtIqd = (amountIqd: number) =>
    formatCurrencyAmount(amountIqd, 'IQD', exchangeRate);
  const isUsdMode = currency === 'USD';

  const totalColCount = 5 + weeks.length + 1; // chevron + faculty + cap + weeks + cycleTotal + monthlyPay + action
  const quickActionDisabled = isClosedCycle || isCycleLocked;

  const getInitials = (name: string) => {
    const parts = (name || 'FM').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  };

  return (
    <div className="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarRange className="w-4 h-4 text-[#540225]" />
          <h3 className="font-headline font-bold text-sm text-[#0b1c30]">
            Weekly Workload Matrix
          </h3>
          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold">
            {sortedRows.length} {sortedRows.length === 1 ? 'Faculty Member' : 'Faculty Members'}
          </span>
        </div>
        <span className="text-[11px] text-slate-400 font-medium">
          Click any row to inspect weekly Theo/Prac splits &amp; courses taught
        </span>
      </div>

      <div className="w-full overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#eff4ff]/70 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 font-bold">
              <th className="py-3.5 pl-4 pr-2 w-10 align-middle" aria-label="Expand details" />
              <SortableHeader
                label="FACULTY MEMBER"
                sortKey="name"
                sortConfig={sortConfig}
                onSort={requestSort}
                className="py-3.5 px-4 whitespace-nowrap min-w-[230px] align-middle"
              />
              <SortableHeader
                label="CAP"
                sortKey="weeklyCap"
                sortConfig={sortConfig}
                onSort={requestSort}
                align="center"
                className="py-3.5 px-3 whitespace-nowrap text-center align-middle"
              />
              {weeks.map((week, idx) => {
                const sortKey = `week_${idx}` as WorkloadSortKey;
                return (
                  <SortableHeader
                    key={week.weekNumber}
                    label={
                      <span className="flex flex-col items-center leading-tight">
                        <span>{week.weekNumber}</span>
                        <span className="text-[10px] font-medium normal-case tracking-normal text-slate-400 mt-0.5">
                          {week.shortRangeLabel}
                        </span>
                      </span>
                    }
                    sortKey={sortKey}
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    align="center"
                    className="py-3 px-3 whitespace-nowrap text-center min-w-[112px] align-middle"
                  />
                );
              })}
              <SortableHeader
                label="CYCLE TOTAL"
                sortKey="cycleTotal"
                sortConfig={sortConfig}
                onSort={requestSort}
                align="right"
                className="py-3.5 px-4 whitespace-nowrap text-right min-w-[115px] align-middle"
              />
              <SortableHeader
                label="MONTHLY PAY"
                sortKey="cyclePay"
                sortConfig={sortConfig}
                onSort={requestSort}
                align="right"
                className="py-3.5 px-4 whitespace-nowrap text-right min-w-[130px] align-middle"
              />
              <th
                className="py-3.5 pl-2 pr-5 w-14 text-right whitespace-nowrap align-middle"
                aria-label="Quick submit"
              />
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 text-xs">
            {sortedRows.length === 0 ? (
              <tr>
                <td colSpan={totalColCount} className="py-14 text-center text-slate-400">
                  No faculty members match your current filter criteria.
                </td>
              </tr>
            ) : (
              sortedRows.map((row) => {
                const isExpanded = expandedIds.has(row.teacherId);
                const activeWeeks = row.weeks.filter((w) => w.totalHours > 0);

                return (
                  <React.Fragment key={row.teacherId}>
                    <tr
                      onClick={() => toggleExpand(row.teacherId)}
                      className={`transition-colors cursor-pointer group ${
                        isExpanded ? 'bg-[#f8f9ff]' : 'hover:bg-[#f8f9ff]'
                      }`}
                    >
                      {/* Expand Chevron */}
                      <td className="py-3.5 pl-4 pr-2 align-middle">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(row.teacherId);
                          }}
                          aria-expanded={isExpanded}
                          aria-label={
                            isExpanded
                              ? `Collapse weekly breakdown for ${row.name}`
                              : `Expand weekly breakdown for ${row.name}`
                          }
                          className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-[#540225] hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-[#540225]" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </button>
                      </td>

                      {/* Faculty Member */}
                      <td className="py-3.5 px-4 align-middle">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-bold text-[11px] border border-slate-200 flex items-center justify-center shrink-0">
                            {getInitials(row.name)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-[#0b1c30] group-hover:text-[#540225] transition-colors truncate">
                              {row.name}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="text-[11px] text-slate-500 truncate">
                                {row.academicTitle}
                              </span>
                              <span
                                className={`inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold border ${
                                  row.contractType === 'Part-Time'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-200/80'
                                }`}
                              >
                                {row.contractType}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                              {fmtCompactRate(row.hourlyRate)}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Weekly Cap */}
                      <td className="py-3.5 px-3 text-center whitespace-nowrap align-middle">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono font-semibold text-[11px]">
                          {Number.isInteger(row.weeklyCap)
                            ? `${row.weeklyCap}h/wk`
                            : `${row.weeklyCap.toFixed(1)}h/wk`}
                        </span>
                      </td>

                      {/* Dynamic Week Columns */}
                      {row.weeks.map((week) => (
                        <td
                          key={week.weekNumber}
                          className="py-3.5 px-3 text-center whitespace-nowrap align-middle"
                        >
                          {week.totalHours === 0 ? (
                            <span className="text-slate-300 font-mono text-xs">0h</span>
                          ) : (
                            <div className="flex flex-col items-center gap-0.5">
                              {week.isOverCap ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-300 font-mono font-bold text-[11px] shadow-2xs"
                                  title={`Exceeds ${row.weeklyCap}h/wk cap by ${formatOverageHours(week.overCapHours)}`}
                                >
                                  <span>
                                    {week.totalHours.toFixed(1)}h (+{formatOverageHours(week.overCapHours)})
                                  </span>
                                </span>
                              ) : (
                                <span className="font-mono font-semibold text-slate-800 text-xs">
                                  {week.totalHours.toFixed(1)}h
                                </span>
                              )}

                              <span className="text-[11px] font-mono tabular-nums text-slate-500 font-medium">
                                {fmtPay(week.weekPay)}
                              </span>

                              {week.pendingHours > 0 && (
                                <span className="text-[10px] font-medium text-amber-700 font-mono">
                                  +{week.pendingHours.toFixed(1)}h pending
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      ))}

                      {/* Cycle Total */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap align-middle">
                        <div className="flex flex-col items-end gap-0.5">
                          <span
                            className={`font-mono tabular-nums font-extrabold text-sm ${
                              row.cycleTotalHours === 0 ? 'text-slate-300' : 'text-[#540225]'
                            }`}
                          >
                            {row.cycleTotalHours.toFixed(1)}h
                          </span>
                          {row.priorCycleCarryover && row.priorCycleCarryover.totalHours > 0 && (
                            <span
                              className="text-[10px] font-mono font-semibold text-indigo-600"
                              title={`Includes ${row.priorCycleCarryover.totalHours.toFixed(1)}h rolled over from prior-cycle teaching dates (${row.priorCycleCarryover.dates.join(', ')})`}
                            >
                              incl. {row.priorCycleCarryover.totalHours.toFixed(1)}h prior cycle
                            </span>
                          )}
                          {row.hasOverCap && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold font-mono">
                              +{formatOverageHours(row.totalOverCapHours)} over
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Monthly Pay */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap align-middle">
                        <div className="flex flex-col items-end gap-0.5">
                          <span
                            className={`font-mono tabular-nums font-extrabold text-sm ${
                              row.cyclePay === 0 ? 'text-slate-300' : 'text-[#0b1c30]'
                            }`}
                          >
                            {fmtPay(row.cyclePay)}
                          </span>
                          {isUsdMode && row.cyclePay > 0 && (
                            <span className="text-[10px] font-mono tabular-nums text-slate-400 font-medium">
                              {fmtIqd(row.cyclePay)}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Quick Submit '+' Action */}
                      <td
                        className="py-3.5 pl-2 pr-5 text-right whitespace-nowrap align-middle"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={quickActionDisabled}
                          onClick={() => onQuickSubmit?.(row)}
                          title={
                            isClosedCycle
                              ? 'Cannot submit hours for a closed past billing cycle'
                              : isCycleLocked
                              ? 'Submissions are paused while Finance locks the current cycle'
                              : `Submit extra hours for ${row.name}`
                          }
                          aria-label={`Submit extra hours for ${row.name}`}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-[#540225] text-[#540225] hover:text-white border border-slate-200 hover:border-[#540225] transition-all shadow-2xs cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-white disabled:hover:text-[#540225] disabled:hover:border-slate-200"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>

                    {/* Expandable Weekly Breakdown Panel */}
                    {isExpanded && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={totalColCount} className="px-6 py-4 border-t border-slate-100">
                          <div className="space-y-3">
                            {/* Panel Header */}
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200/70">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-headline font-bold text-xs text-[#0b1c30]">
                                  Weekly Teaching Load Breakdown ({row.name} • Cap: {row.weeklyCap} hrs/wk • {fmtCompactRate(row.hourlyRate)})
                                </span>
                                {row.hasOverCap && (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-bold">
                                    <AlertTriangle className="w-3 h-3 text-amber-700" />
                                    <span>
                                      Over-Cap: +{formatOverageHours(row.totalOverCapHours)} ({row.overCapWeeksCount}{' '}
                                      {row.overCapWeeksCount === 1 ? 'week' : 'weeks'})
                                    </span>
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                                Cycle Total: <strong className="text-[#540225]">{row.cycleTotalHours.toFixed(1)} hrs</strong>
                                {' • '}
                                <strong className="text-emerald-700">{fmtPay(row.cyclePay)}</strong>
                                {row.cyclePendingHours > 0
                                  ? ` (${row.cycleApprovedHours.toFixed(1)}h approved • ${row.cyclePendingHours.toFixed(1)}h pending)`
                                  : ''}
                              </span>
                            </div>

                            {/* Active Week Cards + Prior-Cycle Carryover Card OR Empty Message */}
                            {activeWeeks.length === 0 &&
                            (!row.priorCycleCarryover || row.priorCycleCarryover.totalHours === 0) ? (
                              <p className="text-xs text-slate-500 italic py-1">
                                No extra hours recorded in this billing cycle.
                              </p>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                {row.priorCycleCarryover && row.priorCycleCarryover.totalHours > 0 && (
                                  <div className="p-3.5 rounded-xl border bg-indigo-50/50 border-indigo-200 shadow-2xs space-y-2.5 transition-all">
                                    {/* Carryover Card Top Row */}
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex flex-col gap-1">
                                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-950">
                                          <span className="px-1.5 py-0.5 rounded bg-indigo-700 text-white font-mono text-[10px]">
                                            Prior-Cycle Carryover
                                          </span>
                                        </span>
                                        {row.priorCycleCarryover.dates.length > 0 && (
                                          <span className="text-[11px] text-indigo-700 font-semibold">
                                            Taught: {row.priorCycleCarryover.dates.join(', ')}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex flex-col items-end">
                                        <span className="font-mono tabular-nums text-xs font-extrabold text-indigo-950">
                                          {row.priorCycleCarryover.totalHours.toFixed(1)} hrs
                                        </span>
                                        <span className="font-mono tabular-nums text-xs font-extrabold text-emerald-700 mt-0.5">
                                          {fmtPay(row.priorCycleCarryover.totalPay)}
                                          {isUsdMode && row.priorCycleCarryover.totalPay > 0 && (
                                            <span className="text-[10px] font-medium text-slate-400 ml-1">
                                              ({fmtIqd(row.priorCycleCarryover.totalPay)})
                                            </span>
                                          )}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Hourly Rate Verification Math */}
                                    <div className="text-[11px] font-mono tabular-nums text-slate-600 flex items-center justify-between bg-white/90 px-2.5 py-1 rounded-lg border border-indigo-200/70">
                                      <span>
                                        {row.priorCycleCarryover.totalHours.toFixed(1)}h × {fmtCompactRate(row.hourlyRate)}
                                      </span>
                                      <span className="font-bold text-slate-800">
                                        {fmtPay(row.priorCycleCarryover.totalPay)}
                                      </span>
                                    </div>

                                    {row.priorCycleCarryover.pendingHours > 0 && (
                                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-600">
                                        <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                                        <span>
                                          Approved: <strong>{row.priorCycleCarryover.approvedHours.toFixed(1)}h</strong> &bull; Pending:{' '}
                                          <strong className="text-amber-800">{row.priorCycleCarryover.pendingHours.toFixed(1)}h</strong>
                                        </span>
                                      </div>
                                    )}

                                    {/* Theoretical vs Practical split */}
                                    <div className="text-[11px] text-slate-600 font-medium flex items-center gap-1.5">
                                      <span>
                                        Theo: <strong className="font-mono text-slate-800">{row.priorCycleCarryover.theoreticalHours.toFixed(1)}h</strong>
                                      </span>
                                      <span className="text-slate-300">&bull;</span>
                                      <span>
                                        Prac: <strong className="font-mono text-slate-800">{row.priorCycleCarryover.practicalHours.toFixed(1)}h</strong>
                                      </span>
                                    </div>

                                    {row.priorCycleCarryover.courseCodes.length > 0 && (
                                      <div className="pt-1.5 border-t border-indigo-200/70 space-y-1">
                                        <span className="text-[10px] uppercase tracking-wider font-bold text-indigo-500 flex items-center gap-1">
                                          <BookOpen className="w-3 h-3" />
                                          COURSES TAUGHT
                                        </span>
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          {row.priorCycleCarryover.courseCodes.map((code) => (
                                            <span
                                              key={code}
                                              className="px-2 py-0.5 rounded-md bg-white text-indigo-800 border border-indigo-200 font-mono font-bold text-[10px]"
                                            >
                                              {code}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    <p className="text-[10px] text-indigo-700/90 font-medium">
                                      Weekly cap checked against prior teaching week &bull; Billed in this cycle
                                    </p>
                                  </div>
                                )}
                                {activeWeeks.map((wk) => (
                                  <div
                                    key={wk.weekNumber}
                                    className={`p-3.5 rounded-xl border space-y-2.5 transition-all ${
                                      wk.isOverCap
                                        ? 'bg-amber-50/60 border-amber-300 shadow-2xs'
                                        : 'bg-white border-slate-200/90 shadow-2xs'
                                    }`}
                                  >
                                    {/* Card Top Row: Week & Date Range + Total/Cap & Payout */}
                                    <div className="flex items-start justify-between gap-2">
                                      <div>
                                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0b1c30]">
                                          <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px]">
                                            {wk.weekNumber}
                                          </span>
                                          <span className="text-slate-600 font-semibold">
                                            {wk.dateRangeLabel}
                                          </span>
                                        </span>
                                      </div>
                                      <div className="flex flex-col items-end">
                                        <span
                                          className={`font-mono tabular-nums text-xs font-extrabold ${
                                            wk.isOverCap ? 'text-amber-950' : 'text-[#540225]'
                                          }`}
                                        >
                                          {wk.totalHours.toFixed(1)} hrs{' '}
                                          <span className="text-[10px] font-medium text-slate-400">
                                            / {row.weeklyCap.toFixed(1)}h cap
                                          </span>
                                        </span>
                                        <span className="font-mono tabular-nums text-xs font-extrabold text-emerald-700 mt-0.5">
                                          {fmtPay(wk.weekPay)}
                                          {isUsdMode && wk.weekPay > 0 && (
                                            <span className="text-[10px] font-medium text-slate-400 ml-1">
                                              ({fmtIqd(wk.weekPay)})
                                            </span>
                                          )}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Hourly Rate Verification Math */}
                                    <div className="text-[11px] font-mono tabular-nums text-slate-500 flex items-center justify-between bg-slate-50/90 px-2.5 py-1 rounded-lg border border-slate-200/70">
                                      <span>
                                        {wk.totalHours.toFixed(1)}h × {fmtCompactRate(row.hourlyRate)}
                                      </span>
                                      <span className="font-bold text-slate-700">
                                        {fmtPay(wk.weekPay)}
                                      </span>
                                    </div>

                                    {/* Over-cap Regular vs Over-Cap split */}
                                    {wk.isOverCap && (
                                      <div className="px-2.5 py-1 rounded-lg bg-amber-100/80 border border-amber-200 text-[11px] font-mono font-semibold text-amber-950 flex items-center justify-between">
                                        <span>Regular: {wk.regularHours.toFixed(1)}h</span>
                                        <span className="text-amber-900 font-bold">
                                          Over-Cap: +{wk.overCapHours.toFixed(1)}h
                                        </span>
                                      </div>
                                    )}

                                    {/* Approved vs Pending breakdown when pending exists */}
                                    {wk.pendingHours > 0 && (
                                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-600">
                                        <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                                        <span>
                                          Approved: <strong>{wk.approvedHours.toFixed(1)}h</strong> &bull; Pending:{' '}
                                          <strong className="text-amber-800">{wk.pendingHours.toFixed(1)}h</strong>
                                        </span>
                                      </div>
                                    )}

                                    {/* Theoretical vs Practical split */}
                                    <div className="text-[11px] text-slate-600 font-medium flex items-center gap-1.5">
                                      <span>
                                        Theo: <strong className="font-mono text-slate-800">{wk.theoreticalHours.toFixed(1)}h</strong>
                                      </span>
                                      <span className="text-slate-300">&bull;</span>
                                      <span>
                                        Prac: <strong className="font-mono text-slate-800">{wk.practicalHours.toFixed(1)}h</strong>
                                      </span>
                                    </div>

                                    {/* Courses Taught Pills */}
                                    {wk.courseCodes.length > 0 && (
                                      <div className="pt-1.5 border-t border-slate-200/70 space-y-1">
                                        <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 flex items-center gap-1">
                                          <BookOpen className="w-3 h-3" />
                                          COURSES TAUGHT
                                        </span>
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          {wk.courseCodes.map((code) => (
                                            <span
                                              key={code}
                                              className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200 font-mono font-bold text-[10px]"
                                            >
                                              {code}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>

          {/* Department Totals Footer */}
          {sortedRows.length > 0 && (
            <tfoot>
              <tr className="bg-slate-100/90 border-t-2 border-slate-200 text-xs font-bold text-[#0b1c30]">
                <td className="py-3.5 pl-4 pr-2" />
                <td className="py-3.5 px-4 uppercase tracking-wider text-[11px] text-slate-700">
                  Department Totals ({sortedRows.length} Staff)
                </td>
                <td className="py-3.5 px-3 text-center text-slate-400 font-mono text-[11px]">—</td>
                {footerTotals.perWeek.map((wkTot, idx) => (
                  <td
                    key={`foot-w-${idx}`}
                    className="py-3.5 px-3 text-center whitespace-nowrap font-mono tabular-nums"
                  >
                    <div className="flex flex-col items-center gap-0.5">
                      <span className={wkTot.total === 0 ? 'text-slate-400' : 'text-[#0b1c30]'}>
                        {wkTot.total.toFixed(1)}h
                      </span>
                      {wkTot.pay > 0 && (
                        <span className="text-[11px] font-semibold text-slate-600">
                          {fmtPay(wkTot.pay)}
                        </span>
                      )}
                      {wkTot.pending > 0 && (
                        <span className="text-[10px] font-medium text-amber-700">
                          +{wkTot.pending.toFixed(1)}h pend.
                        </span>
                      )}
                    </div>
                  </td>
                ))}
                <td className="py-3.5 px-4 text-right whitespace-nowrap font-mono tabular-nums">
                  <div className="flex flex-col items-end gap-0.5">
                    <span className="text-sm font-extrabold text-[#540225]">
                      {footerTotals.cycleTotal.toFixed(1)}h
                    </span>
                    {footerTotals.totalOverCap > 0 && (
                      <span className="text-[10px] font-bold text-rose-700">
                        +{formatOverageHours(footerTotals.totalOverCap)} over
                      </span>
                    )}
                  </div>
                </td>
                <td className="py-3.5 px-4 text-right whitespace-nowrap font-mono tabular-nums">
                  <div className="flex flex-col items-end gap-0.5">
                    <span className="text-sm font-extrabold text-[#0b1c30]">
                      {fmtPay(footerTotals.cyclePay)}
                    </span>
                    {isUsdMode && footerTotals.cyclePay > 0 && (
                      <span className="text-[10px] font-semibold text-slate-500">
                        {fmtIqd(footerTotals.cyclePay)}
                      </span>
                    )}
                  </div>
                </td>
                <td className="py-3.5 pl-2 pr-5" />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
