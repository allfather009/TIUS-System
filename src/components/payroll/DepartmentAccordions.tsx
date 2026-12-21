'use client';

import React, { useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, Banknote, Search, ArrowRight } from 'lucide-react';
import { DepartmentPayrollGroup, PayrollFacultyRow } from '@/types/payroll';
import { TeacherLogsModal } from './TeacherLogsModal';
import { formatCurrencyAmount, formatHourlyRate, formatSplitCashPayout } from '@/lib/utils/currency';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { comparePrimitives, useTableSort } from '@/hooks/useTableSort';

interface DepartmentAccordionsProps {
  departments: DepartmentPayrollGroup[];
  viewMode: 'by-department' | 'flat-list';
  searchQuery: string;
  statusFilter: 'all' | 'finalized' | 'pending';
  selectedRowIds: Set<string>;
  onToggleRow: (id: string) => void;
  onToggleAllRows?: (allRowIds: string[]) => void;
  onViewLogs?: (row: PayrollFacultyRow) => void;
  currency?: 'USD' | 'IQD';
  exchangeRate?: number;
  roundingStep?: number;
  emptyArchiveHref?: string;
}

export function DepartmentAccordions({
  departments,
  viewMode,
  searchQuery,
  statusFilter,
  selectedRowIds,
  onToggleRow,
  onToggleAllRows,
  onViewLogs,
  currency = 'USD',
  exchangeRate = 150000,
  roundingStep = 250,
  emptyArchiveHref,
}: DepartmentAccordionsProps) {
  // Track expanded state of each department accordion
  const [expandedDepts, setExpandedDepts] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    departments.forEach((d) => {
      initial[d.id] = d.isInitiallyExpanded ?? true;
    });
    return initial;
  });

  // Keep expanded state synchronized when departments load asynchronously
  React.useEffect(() => {
    setExpandedDepts((prev) => {
      const next = { ...prev };
      departments.forEach((d) => {
        if (next[d.id] === undefined) {
          next[d.id] = d.isInitiallyExpanded ?? true;
        }
      });
      return next;
    });
  }, [departments]);

  // Modal state for viewing itemized logs
  const [activeFacultyForLogs, setActiveFacultyForLogs] = useState<PayrollFacultyRow | null>(null);

  const handleOpenLogs = (row: PayrollFacultyRow) => {
    if (onViewLogs) {
      onViewLogs(row);
    }
    setActiveFacultyForLogs(row);
  };

  const toggleDept = (deptId: string) => {
    setExpandedDepts((prev) => ({
      ...prev,
      [deptId]: !prev[deptId],
    }));
  };

  const fmtRate = (rate: number) => formatHourlyRate(rate, currency, exchangeRate);
  const fmtGross = (amount: number) => formatCurrencyAmount(amount, currency, exchangeRate);

  // Helper for avatar colors
  const getAvatarClass = (color: string) => {
    switch (color) {
      case 'pink':
        return 'bg-pink-100 text-pink-700 ring-pink-200';
      case 'blue':
        return 'bg-blue-100 text-blue-700 ring-blue-200';
      case 'yellow':
        return 'bg-amber-100 text-amber-800 ring-amber-200';
      case 'purple':
        return 'bg-purple-100 text-purple-700 ring-purple-200';
      case 'emerald':
        return 'bg-emerald-100 text-emerald-800 ring-emerald-200';
      default:
        return 'bg-slate-100 text-slate-700 ring-slate-200';
    }
  };

  // Filter helper for rows
  const filterRow = useCallback(
    (row: PayrollFacultyRow) => {
      // Search filter
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matches =
          row.name.toLowerCase().includes(q) ||
          row.email.toLowerCase().includes(q) ||
          (row.academicRank && row.academicRank.toLowerCase().includes(q)) ||
          (row.departmentName && row.departmentName.toLowerCase().includes(q));
        if (!matches) return false;
      }

      // Status filter
      if (statusFilter === 'finalized') {
        return row.status === 'Finalized' || row.status === 'Paid' || row.status === 'Approved';
      }
      if (statusFilter === 'pending') {
        return row.status === 'Pending Disbursal' || row.status === 'Approved';
      }

      return true;
    },
    [searchQuery, statusFilter]
  );

  // Departments always sorted A -> Z by default
  const sortedDepartments = useMemo(() => {
    return [...departments].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
    );
  }, [departments]);

  type FlatPayrollRow = PayrollFacultyRow & { departmentTitle: string };

  const filteredFlatRows = useMemo<FlatPayrollRow[]>(() => {
    const list: FlatPayrollRow[] = [];
    sortedDepartments.forEach((dept) => {
      dept.rows.forEach((row) => {
        if (filterRow(row)) {
          list.push({ ...row, departmentTitle: dept.name });
        }
      });
    });
    return list;
  }, [sortedDepartments, filterRow]);

  const payrollSortComparators = useMemo(
    () => ({
      name: {
        accessor: (r: FlatPayrollRow) => r.name || '',
        type: 'string' as const,
      },
      department: {
        accessor: (r: FlatPayrollRow) => r.departmentTitle || r.departmentName || '',
        type: 'string' as const,
      },
      contractType: {
        accessor: (r: FlatPayrollRow) => r.contractType || '',
        type: 'string' as const,
      },
      approvedRate: {
        accessor: (r: FlatPayrollRow) => Number(r.approvedRate),
        type: 'number' as const,
      },
      billedHours: {
        accessor: (r: FlatPayrollRow) => Number(r.billedHours),
        type: 'number' as const,
      },
      calculatedGross: {
        accessor: (r: FlatPayrollRow) => Number(r.calculatedGross),
        type: 'number' as const,
      },
      status: {
        accessor: (r: FlatPayrollRow) => r.status || '',
        type: 'string' as const,
      },
    }),
    []
  );

  const payrollDefaultSort = useMemo(
    () => ({ key: 'name' as const, direction: 'asc' as const }),
    []
  );

  const {
    sortedData: sortedFlatRows,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: filteredFlatRows,
    defaultSort: payrollDefaultSort,
    comparators: payrollSortComparators,
  });

  // Apply the same active sortConfig to rows inside each department accordion
  const sortDeptRows = useCallback(
    (rows: PayrollFacultyRow[], deptName: string): PayrollFacultyRow[] => {
      const descriptor = payrollSortComparators[sortConfig.key];
      if (!descriptor?.accessor || rows.length <= 1) return rows;
      return [...rows].sort((a, b) =>
        comparePrimitives(
          descriptor.accessor({ ...a, departmentTitle: deptName }),
          descriptor.accessor({ ...b, departmentTitle: deptName }),
          sortConfig.direction,
          descriptor.type
        )
      );
    },
    [payrollSortComparators, sortConfig]
  );

  // Handle department-level select all
  const handleToggleDeptRows = (rows: PayrollFacultyRow[]) => {
    if (!onToggleAllRows) {
      rows.forEach((r) => onToggleRow(r.id));
      return;
    }
    const allSelected = rows.every((r) => selectedRowIds.has(r.id));
    if (allSelected) {
      // Unselect all in this department
      const remaining = Array.from(selectedRowIds).filter((id) => !rows.some((r) => r.id === id));
      onToggleAllRows(remaining);
    } else {
      // Select all in this department
      const merged = Array.from(new Set([...Array.from(selectedRowIds), ...rows.map((r) => r.id)]));
      onToggleAllRows(merged);
    }
  };

  // Flat staff list view
  if (viewMode === 'flat-list') {
    const allRows = sortedFlatRows;
    const isAllFlatSelected = allRows.length > 0 && allRows.every((r) => selectedRowIds.has(r.id));

    return (
      <>
        <div className="bg-white rounded-2xl shadow-xs border border-slate-100 overflow-hidden">
          <div className="p-4 px-6 border-b border-slate-100 flex items-center justify-between">
            <h3 className="font-headline font-bold text-sm text-[#0b1c30]">
              Flat Staff List Across All University Faculties
            </h3>
            <span className="text-xs text-slate-500 font-medium">
              Showing {allRows.length} teaching staff records
            </span>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#eff4ff]/60 border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400 font-bold">
                  <th className="py-3 px-4 w-12 text-center">
                    <input
                      type="checkbox"
                      aria-label="Select all rows"
                      checked={isAllFlatSelected}
                      onChange={() => handleToggleDeptRows(allRows)}
                      className="w-4 h-4 rounded border-slate-300 text-[#540225] focus:ring-[#721c3b] cursor-pointer"
                    />
                  </th>
                  <SortableHeader
                    label="Faculty Beneficiary"
                    sortKey="name"
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    className="py-3 px-6"
                  />
                  <SortableHeader
                    label="Department"
                    sortKey="department"
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    className="py-3 px-4"
                  />
                  <th className="py-3 px-4">Submitted By (HoD)</th>
                  <SortableHeader
                    label="Contract Type"
                    sortKey="contractType"
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    className="py-3 px-4"
                  />
                  <SortableHeader
                    label="Approved Rate"
                    sortKey="approvedRate"
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    className="py-3 px-4"
                  />
                  <SortableHeader
                    label="Billed Hours"
                    sortKey="billedHours"
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    className="py-3 px-4"
                  />
                  <SortableHeader
                    label="Calculated Gross"
                    sortKey="calculatedGross"
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    className="py-3 px-4"
                  />
                  <SortableHeader
                    label="Status"
                    sortKey="status"
                    sortConfig={sortConfig}
                    onSort={requestSort}
                    className="py-3 px-4"
                  />
                  <th className="py-3 px-6 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {allRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400 space-y-3">
                      <p>No faculty records match your criteria.</p>
                      {!searchQuery.trim() && emptyArchiveHref && (
                        <div className="pt-1">
                          <Link
                            href={emptyArchiveHref}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-[#540225] border border-slate-200 hover:border-[#540225]/30 text-xs font-semibold shadow-2xs transition-all"
                          >
                            <span>View Payment Archive</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  allRows.map((row) => (
                    <tr
                      key={row.id}
                      className={`hover:bg-slate-50/70 transition-colors ${
                        selectedRowIds.has(row.id) ? 'bg-[#540225]/5' : ''
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-3.5 px-4 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.name}`}
                          checked={selectedRowIds.has(row.id)}
                          onChange={() => onToggleRow(row.id)}
                          className="w-4 h-4 rounded border-slate-300 text-[#540225] focus:ring-[#721c3b] cursor-pointer"
                        />
                      </td>

                      {/* Faculty Beneficiary */}
                      <td className="py-3 px-6">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs ring-2 shrink-0 ${getAvatarClass(
                              row.avatarBgColor
                            )}`}
                          >
                            {row.avatarInitials}
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="font-bold text-[#0b1c30] truncate">{row.name}</span>
                            <span className="text-[11px] text-slate-500 truncate">{row.email}</span>
                            {row.hasPriorCycleEntries && (
                              <span
                                className="inline-flex items-center whitespace-nowrap w-fit mt-1 text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200/80 rounded px-1.5 py-0.5 leading-none"
                                title="Includes approved hours taught in a prior cycle"
                              >
                                Prior-cycle hours
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Department */}
                      <td className="py-3 px-4 text-slate-700 font-medium truncate max-w-[180px]">
                        {row.departmentTitle}
                      </td>

                      {/* Submitted By (HoD) */}
                      <td className="py-3 px-4">
                        <div className="flex flex-col">
                          <span className="font-semibold text-slate-800 text-[11px] truncate max-w-[140px]" title={row.submittedByName || 'Head of Department'}>
                            {row.submittedByName || 'Head of Department'}
                          </span>
                          <span className="text-[10px] text-slate-400">HoD Submitter</span>
                        </div>
                      </td>

                      {/* Contract Type */}
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                            row.contractType === 'Full-Time'
                              ? 'bg-[#eff4ff] text-blue-700 border border-blue-100'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {row.contractType}
                        </span>
                      </td>

                      {/* Approved Rate */}
                      <td className="py-3 px-4 text-slate-600 font-medium">
                        {fmtRate(row.approvedRate)}
                      </td>

                      {/* Billed Hours */}
                      <td className="py-3 px-4 font-semibold text-slate-800">
                        {row.billedHours.toFixed(1)} hrs
                      </td>

                      {/* Calculated Gross */}
                      <td className="py-3 px-4 font-bold text-[#540225] text-sm">
                        {(() => {
                          const split = formatSplitCashPayout(row.calculatedGross, currency, exchangeRate, roundingStep);
                          const isUsd = currency === 'USD';
                          return (
                            <div className="flex flex-col">
                              <span className="font-bold text-[#540225] text-sm whitespace-nowrap">
                                {isUsd ? `${split.exactUSDFormatted} USD` : split.formattedDisplay}
                              </span>
                              {isUsd && (split.isSplit || split.isOnlyIQD) && (
                                <span className="text-[10px] text-slate-500 font-medium">
                                  ({split.formattedDisplay})
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4">
                        {row.status === 'Paid' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 text-[11px] font-bold border border-emerald-200 shadow-2xs">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                            Paid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ffdea8] text-[#271900] text-[11px] font-bold border border-amber-200 shadow-2xs">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#7c5800]" />
                            Approved
                          </span>
                        )}
                      </td>

                      {/* Details: View Logs */}
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleOpenLogs(row)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 hover:text-[#540225] hover:border-[#540225]/30 text-xs font-semibold shadow-2xs transition-all cursor-pointer"
                          title="View individual timesheet session logs"
                        >
                          <Search className="w-3.5 h-3.5 text-slate-400" />
                          <span>View Logs</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Breakdown Modal */}
        <TeacherLogsModal
          isOpen={!!activeFacultyForLogs}
          onClose={() => setActiveFacultyForLogs(null)}
          facultyRow={activeFacultyForLogs}
          currency={currency}
          exchangeRate={exchangeRate}
          roundingStep={roundingStep}
        />
      </>
    );
  }

  // Grouped by Department View (Accordions)
  if (departments.length === 0) {
    return (
      <div className="bg-white rounded-3xl p-12 text-center border border-slate-200/80 shadow-xs space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-slate-50 text-slate-600 border border-slate-200/70 flex items-center justify-center mx-auto mb-2">
          <Banknote className="w-6 h-6 text-[#540225]" />
        </div>
        <h4 className="font-headline font-bold text-base text-[#0b1c30]">
          No Timesheets Found for this Disbursal View
        </h4>
        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          There are currently no timesheets matching this filter. Approved timesheets waiting for cash payment appear in the Active view, while paid timesheets are recorded in the Payment Archive.
        </p>
        {!searchQuery.trim() && emptyArchiveHref && (
          <div className="pt-2">
            <Link
              href={emptyArchiveHref}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-[#540225] border border-slate-200 hover:border-[#540225]/30 text-xs font-semibold shadow-2xs transition-all"
            >
              <span>View Payment Archive</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="space-y-4">
        {sortedDepartments.map((dept) => {
          const isExpanded = expandedDepts[dept.id] !== undefined ? expandedDepts[dept.id] : (dept.isInitiallyExpanded ?? true);
          const visibleRows = sortDeptRows(dept.rows.filter(filterRow), dept.name);
          const isDeptAllSelected =
            visibleRows.length > 0 && visibleRows.every((r) => selectedRowIds.has(r.id));

          // If filtering by search/status and no rows match, we hide the accordion or show empty
          if (searchQuery && visibleRows.length === 0) {
            return null;
          }

          return (
            <div
              key={dept.id}
              className="rounded-2xl bg-white shadow-xs border border-slate-100 overflow-hidden transition-all"
            >
              {/* Accordion Header Bar */}
              <div
                onClick={() => toggleDept(dept.id)}
                className="p-4 px-6 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70 transition-colors select-none"
              >
                {/* Left: Chevron, Department Name, Faculty Badge */}
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label={isExpanded ? 'Collapse department' : 'Expand department'}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 bg-slate-50 border border-slate-200 transition-colors"
                  >
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-700" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-700" />
                    )}
                  </button>

                  <h3 className="font-headline font-bold text-sm sm:text-base text-[#0b1c30]">
                    {dept.name}
                  </h3>

                  <span className="px-2.5 py-0.5 rounded-md bg-[#eff4ff] text-blue-900 text-[11px] font-semibold border border-blue-100">
                    {dept.facultyCount} Faculty
                  </span>
                </div>

                {/* Right: Dept Hours, Subtotal, Audit Status Badge */}
                <div className="flex items-center gap-3 text-xs flex-wrap md:flex-nowrap">
                  <span className="text-slate-500 font-medium">
                    Dept Hours:{' '}
                    <strong className="text-slate-800 font-semibold">{dept.totalDeptHours.toFixed(1)} hrs</strong>
                  </span>

                  <span className="text-slate-300">•</span>

                  <span className="text-slate-500 font-medium">
                    Subtotal:{' '}
                    {(() => {
                      const deptSplit = formatSplitCashPayout(dept.subtotalGross, currency, exchangeRate, roundingStep);
                      const isUsd = currency === 'USD';
                      return (
                        <>
                          <strong className="text-[#540225] font-bold text-sm">
                            {isUsd ? `${deptSplit.exactUSDFormatted} USD` : deptSplit.formattedDisplay}
                          </strong>
                          {isUsd && (deptSplit.isSplit || deptSplit.isOnlyIQD) && (
                            <span className="text-[11px] text-slate-500 font-normal ml-1">
                              ({deptSplit.formattedDisplay})
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </span>
                </div>
              </div>

              {/* Accordion Content: Data Table */}
              {isExpanded && (
                <div className="w-full border-t border-slate-100 overflow-x-auto animate-in fade-in duration-200">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#eff4ff]/60 border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400 font-bold">
                        <th className="py-3 px-4 w-12 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Select all in ${dept.name}`}
                            checked={isDeptAllSelected}
                            onChange={(e) => {
                              e.stopPropagation();
                              handleToggleDeptRows(visibleRows);
                            }}
                            className="w-4 h-4 rounded border-slate-300 text-[#540225] focus:ring-[#721c3b] cursor-pointer"
                          />
                        </th>
                        <SortableHeader
                          label="Faculty Beneficiary"
                          sortKey="name"
                          sortConfig={sortConfig}
                          onSort={requestSort}
                          className="py-3 px-6"
                        />
                        <th className="py-3 px-4">Submitted By (HoD)</th>
                        <SortableHeader
                          label="Contract Type"
                          sortKey="contractType"
                          sortConfig={sortConfig}
                          onSort={requestSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Approved Rate"
                          sortKey="approvedRate"
                          sortConfig={sortConfig}
                          onSort={requestSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Billed Hours"
                          sortKey="billedHours"
                          sortConfig={sortConfig}
                          onSort={requestSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Calculated Gross"
                          sortKey="calculatedGross"
                          sortConfig={sortConfig}
                          onSort={requestSort}
                          className="py-3 px-4"
                        />
                        <SortableHeader
                          label="Status"
                          sortKey="status"
                          sortConfig={sortConfig}
                          onSort={requestSort}
                          className="py-3 px-4"
                        />
                        <th className="py-3 px-6 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {visibleRows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="py-8 text-center text-slate-400">
                            No matching faculty members in this department.
                          </td>
                        </tr>
                      ) : (
                        visibleRows.map((row) => (
                          <tr
                            key={row.id}
                            className={`hover:bg-[#f8f9ff] transition-colors group ${
                              selectedRowIds.has(row.id) ? 'bg-[#540225]/5' : ''
                            }`}
                          >
                            {/* Checkbox */}
                            <td className="py-3.5 px-4 text-center">
                              <input
                                type="checkbox"
                                aria-label={`Select ${row.name}`}
                                checked={selectedRowIds.has(row.id)}
                                onChange={() => onToggleRow(row.id)}
                                className="w-4 h-4 rounded border-slate-300 text-[#540225] focus:ring-[#721c3b] cursor-pointer"
                              />
                            </td>

                            {/* Faculty Beneficiary */}
                            <td className="py-3.5 px-6">
                              <div className="flex items-center gap-3">
                                <div
                                  className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs ring-2 shrink-0 ${getAvatarClass(
                                    row.avatarBgColor
                                  )}`}
                                >
                                  {row.avatarInitials}
                                </div>
                                <div className="flex flex-col min-w-0">
                                  <span className="font-bold text-[#0b1c30] group-hover:text-[#540225] transition-colors truncate">
                                    {row.name}
                                  </span>
                                  <span className="text-[11px] text-slate-500 truncate">
                                    {row.email}
                                  </span>
                                  {row.hasPriorCycleEntries && (
                                    <span
                                      className="inline-flex items-center whitespace-nowrap w-fit mt-1 text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200/80 rounded px-1.5 py-0.5 leading-none"
                                      title="Includes approved hours taught in a prior cycle"
                                    >
                                      Prior-cycle hours
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Submitted By (HoD) */}
                            <td className="py-3.5 px-4">
                              <div className="flex flex-col">
                                <span className="font-semibold text-slate-800 text-[11px] truncate max-w-[140px]" title={row.submittedByName || 'Head of Department'}>
                                  {row.submittedByName || 'Head of Department'}
                                </span>
                                <span className="text-[10px] text-slate-400">HoD Submitter</span>
                              </div>
                            </td>

                            {/* Contract Type */}
                            <td className="py-3.5 px-4">
                              <span
                                className={`inline-block px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                                  row.contractType === 'Full-Time'
                                    ? 'bg-[#eff4ff] text-blue-700 border border-blue-100'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                                }`}
                              >
                                {row.contractType}
                              </span>
                            </td>

                            {/* Approved Rate */}
                            <td className="py-3.5 px-4 text-slate-600 font-medium">
                              {fmtRate(row.approvedRate)}
                            </td>

                            {/* Billed Hours */}
                            <td className="py-3.5 px-4 font-semibold text-slate-800">
                              {row.billedHours.toFixed(1)} hrs
                            </td>

                            {/* Calculated Gross */}
                            <td className="py-3.5 px-4 font-bold text-[#0b1c30] group-hover:text-[#540225] text-sm">
                              {(() => {
                                const split = formatSplitCashPayout(row.calculatedGross, currency, exchangeRate, roundingStep);
                                const isUsd = currency === 'USD';
                                return (
                                  <div className="flex flex-col">
                                    <span className="font-bold text-[#0b1c30] group-hover:text-[#540225] text-sm whitespace-nowrap">
                                      {isUsd ? `${split.exactUSDFormatted} USD` : split.formattedDisplay}
                                    </span>
                                    {isUsd && (split.isSplit || split.isOnlyIQD) && (
                                      <span className="text-[10px] text-slate-500 font-medium">
                                        ({split.formattedDisplay})
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>

                            {/* Status */}
                            <td className="py-3.5 px-4">
                              {row.status === 'Paid' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 text-[11px] font-bold border border-emerald-200 shadow-2xs">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                                  Paid
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ffdea8] text-[#271900] text-[11px] font-bold border border-amber-200 shadow-2xs">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#7c5800]" />
                                  Approved
                                </span>
                              )}
                            </td>

                            {/* Details: View Logs */}
                            <td className="py-3.5 px-6 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleOpenLogs(row)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 hover:text-[#540225] hover:border-[#540225]/30 text-xs font-semibold shadow-2xs transition-all cursor-pointer"
                                title="View individual timesheet session logs"
                              >
                                <Search className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#540225]" />
                                <span>View Logs</span>
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Breakdown Modal */}
      <TeacherLogsModal
        isOpen={!!activeFacultyForLogs}
        onClose={() => setActiveFacultyForLogs(null)}
        facultyRow={activeFacultyForLogs}
        currency={currency}
        exchangeRate={exchangeRate}
        roundingStep={roundingStep}
      />
    </>
  );
}
