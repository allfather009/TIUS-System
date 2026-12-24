'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';
import { useTableSort } from '@/hooks/useTableSort';
import { SortableHeader } from '@/components/ui/SortableHeader';
import {
  AuditCategory,
  AuditKpiMetrics,
  AuditLog,
} from '@/types/database';
import {
  fetchAuditLogs,
  exportAuditLogsToCsv,
  formatAuditTimestamp,
  formatActorRoleLabel,
  formatAuditTargetLabel,
  formatAuditRowSummary,
  getEventTypeConfig,
  getActorRoleBadgeClass,
  EMPTY_AUDIT_METRICS,
} from '@/lib/services/auditService';
import { AuditInspectModal } from '@/components/admin/AuditInspectModal';
import { createClient } from '@/lib/supabase/client';
import {
  ShieldAlert,
  Lock,
  ShieldCheck,
  Search,
  FileSpreadsheet,
  Eye,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  X,
} from 'lucide-react';

type AuditDateRange = 'all' | 'active_cycle' | '7d' | '30d';
type AuditSortKey = 'created_at' | 'actor_name' | 'event_type' | 'target_label';

export default function AuditLogsPage() {
  const { user, role, isSuperAdmin, hasPermission, activeViewLabel } = useSession();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const activeRole = role || 'TEACHER';
  const sessionChecked = Boolean(user || role) || mounted;

  // Strict clearance check
  const isAuthorized =
    isSuperAdmin || (hasPermission?.('can_audit_logs') ?? false);

  // Filter States
  const [selectedCategory, setSelectedCategory] = useState<AuditCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateRange, setDateRange] = useState<AuditDateRange>('all');
  const [activeCycleRange, setActiveCycleRange] = useState<string>('');

  // Data States
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [metrics, setMetrics] = useState<AuditKpiMetrics>(EMPTY_AUDIT_METRICS);
  const [loading, setLoading] = useState(true);

  // Pagination State (25 or 50 per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<25 | 50>(25);

  // Inspect Modal State
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);
  const [isInspectOpen, setIsInspectOpen] = useState(false);

  // Debounce search input cleanly
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Load audit data
  const loadData = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setLoading(true);
        const res = await fetchAuditLogs({
          category: selectedCategory,
          search: debouncedSearch,
          dateRange,
        });

        setLogs(res.logs);
        setMetrics(res.metrics);
        if (res.activeCycleRange) {
          setActiveCycleRange(res.activeCycleRange);
        }
      } catch (err) {
        console.warn('[Audit Page] Failed to load audit logs:', err);
      } finally {
        setLoading(false);
      }
    },
    [selectedCategory, debouncedSearch, dateRange]
  );

  useEffect(() => {
    if (!isAuthorized) return;
    loadData();
    setCurrentPage(1);
  }, [isAuthorized, loadData]);

  // Realtime listener with 300ms debounce
  useEffect(() => {
    if (!isAuthorized) return;
    const supabase = createClient();
    let debounceTimer: NodeJS.Timeout | null = null;

    const channel = supabase
      .channel('realtime-audit-logs-page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'audit_logs' }, () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          loadData(true);
        }, 300);
      })
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [isAuthorized, loadData]);

  // Global Table Sorting (default: TIMESTAMP descending, newest first)
  const sortComparators = useMemo(
    () => ({
      created_at: {
        accessor: (l: AuditLog) => l.created_at,
        type: 'date' as const,
      },
      actor_name: {
        accessor: (l: AuditLog) => l.actor_name || '',
        type: 'string' as const,
        tieBreaker: (l: AuditLog) => l.created_at,
        tieBreakerDirection: 'desc' as const,
        tieBreakerType: 'date' as const,
      },
      event_type: {
        accessor: (l: AuditLog) => getEventTypeConfig(l.action, l.entity_type).label,
        type: 'string' as const,
        tieBreaker: (l: AuditLog) => l.created_at,
        tieBreakerDirection: 'desc' as const,
        tieBreakerType: 'date' as const,
      },
      target_label: {
        accessor: (l: AuditLog) => formatAuditTargetLabel(l).display,
        type: 'string' as const,
        tieBreaker: (l: AuditLog) => l.created_at,
        tieBreakerDirection: 'desc' as const,
        tieBreakerType: 'date' as const,
      },
    }),
    []
  );

  const handleSortChange = useCallback(() => {
    setCurrentPage(1);
  }, []);

  const {
    sortedData: sortedLogs,
    sortConfig,
    requestSort,
  } = useTableSort<AuditLog, AuditSortKey>({
    data: logs,
    defaultSort: { key: 'created_at', direction: 'desc' },
    comparators: sortComparators,
    onSortChange: handleSortChange,
  });

  // Pagination calculations (runs AFTER filtering and sorting)
  const totalPages = Math.max(1, Math.ceil(sortedLogs.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedLogs = useMemo(() => {
    const startIndex = (safePage - 1) * pageSize;
    return sortedLogs.slice(startIndex, startIndex + pageSize);
  }, [sortedLogs, safePage, pageSize]);

  // Generate windowed page numbers
  const pageNumbers = useMemo(() => {
    const pages: (number | string)[] = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else if (safePage <= 4) {
      pages.push(1, 2, 3, 4, 5, '...', totalPages);
    } else if (safePage >= totalPages - 3) {
      pages.push(
        1,
        '...',
        totalPages - 4,
        totalPages - 3,
        totalPages - 2,
        totalPages - 1,
        totalPages
      );
    } else {
      pages.push(1, '...', safePage - 1, safePage, safePage + 1, '...', totalPages);
    }
    return pages;
  }, [safePage, totalPages]);

  const dateRangeOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: 'all', label: 'All Time' },
      {
        value: 'active_cycle',
        label: activeCycleRange ? `Active Cycle (${activeCycleRange})` : 'Active Cycle',
      },
      { value: '7d', label: 'Last 7 Days' },
      { value: '30d', label: 'Last 30 Days' },
    ],
    [activeCycleRange]
  );

  const categoryTabs = useMemo(() => {
    const base: Array<{ id: AuditCategory; label: string; count: number }> = [
      { id: 'ALL', label: 'All Events', count: metrics.totalEvents },
      { id: 'WORKFLOW', label: 'Timesheet Workflow', count: metrics.workflowDecisions },
      { id: 'GOVERNANCE', label: 'Roles & Governance', count: metrics.roleModifications },
      { id: 'FINANCE', label: 'Finance & Rates', count: metrics.financialChanges },
    ];
    if ((metrics.structureChanges || 0) > 0 || selectedCategory === 'STRUCTURE') {
      base.push({
        id: 'STRUCTURE',
        label: 'System & Structure',
        count: metrics.structureChanges || 0,
      });
    }
    return base;
  }, [metrics, selectedCategory]);

  const handleOpenInspect = (log: AuditLog) => {
    setSelectedLog(log);
    setIsInspectOpen(true);
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((n) => n[0].toUpperCase())
      .join('');
  };

  // Render clean, rounded, de-duplicated visual diff chips
  const renderVisualSummary = (log: AuditLog) => {
    const summary = formatAuditRowSummary(log);
    if (!summary) return <span className="text-slate-400 font-mono text-xs">—</span>;

    if (summary.includes('→')) {
      const parts = summary.split(/[;|]/);
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          {parts.map((p, idx) => {
            const trimmed = p.trim();
            if (!trimmed) return null;
            if (trimmed.includes('→')) {
              const [before, after] = trimmed.split('→').map((s) => s.trim());
              return (
                <span key={idx} className="inline-flex items-center gap-1 text-xs flex-wrap">
                  <code className="bg-slate-100 text-slate-700 border border-slate-200/80 px-1.5 py-0.5 rounded font-mono text-[11px]">
                    {before}
                  </code>
                  <ArrowRight className="w-3 h-3 text-slate-400 inline shrink-0" />
                  <code className="bg-emerald-50 text-emerald-800 border border-emerald-200/80 px-1.5 py-0.5 rounded font-mono text-[11px] font-bold">
                    {after}
                  </code>
                </span>
              );
            }
            return (
              <span
                key={idx}
                className="text-[11px] text-slate-600 font-mono bg-slate-50 border border-slate-200/70 px-1.5 py-0.5 rounded"
              >
                {trimmed}
              </span>
            );
          })}
        </div>
      );
    }

    if (summary.includes('|')) {
      const [primary, ...rest] = summary.split('|').map((s) => s.trim()).filter(Boolean);
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-slate-800">{primary}</span>
          {rest.map((meta, idx) => (
            <span
              key={idx}
              className="text-[11px] font-mono text-slate-600 bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 rounded"
            >
              {meta}
            </span>
          ))}
        </div>
      );
    }

    return (
      <span className="text-xs font-medium text-slate-700 leading-snug">
        {summary}
      </span>
    );
  };

  const handleExportCsv = () => {
    const scopeParts = [
      selectedCategory !== 'ALL' ? selectedCategory : '',
      dateRange !== 'all' ? dateRange : '',
    ].filter(Boolean);
    exportAuditLogsToCsv(sortedLogs, scopeParts.join('_'));
  };

  // Access Denied Screen
  if (sessionChecked && !isAuthorized) {
    return (
      <div className="min-h-screen bg-[#f8f9ff] flex flex-col justify-between">
        <Sidebar activeRole={activeRole} />
        <div className="portal-content-offset flex-1 flex flex-col">
          <Header
            breadcrumbCategory="TIU Central Administration"
            breadcrumbPage="Access Denied"
            activeViewLabel={activeViewLabel}
          />
          <main className="flex-1 flex items-center justify-center p-8 pt-24">
            <div className="max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-red-200 p-8 sm:p-10 text-center relative overflow-hidden">
              <div className="w-16 h-16 rounded-2xl bg-red-50 text-[#ba1a1a] flex items-center justify-center mx-auto mb-5 border border-red-200 shadow-sm">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-800 text-xs font-bold uppercase tracking-wider mb-3 border border-red-200">
                <Lock className="w-3.5 h-3.5 text-[#ba1a1a]" />
                403 Forbidden • Clearance Required
              </div>
              <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight mb-3">
                Audit Logs Access Blocked
              </h1>
              <p className="text-sm text-slate-500 max-w-md mx-auto mb-6">
                You do not possess the required clearance (
                <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">can_audit_logs</code>
                ) to view administrative audit trails.
              </p>
              <Link
                href="/"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-md"
              >
                Return to Authorized Portal
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f9ff]">
      <Sidebar activeRole={activeRole} activeItem="audit-logs" />
      <div className="portal-content-offset flex flex-col min-h-screen">
        <Header
          breadcrumbCategory="Institutional Governance"
          breadcrumbPage="Audit & Compliance Logs"
          activeViewLabel={activeViewLabel}
        />

        <main className="flex-1 w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-5">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight">
                  Executive Audit &amp; Compliance Log
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-3xl">
                  Immutable institutional record of workflow approvals, governance updates, academic rate changes, and structural modifications.
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={loading || sortedLogs.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold border border-slate-200 hover:border-slate-300 transition-all shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Filter Bar & Mutually Exclusive Category Tabs */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-4 shadow-2xs space-y-3">
              <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
                {/* Mutually Exclusive Category Tabs (TIU Burgundy Active Pill) */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {categoryTabs.map((tab) => {
                    const isActive = selectedCategory === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSelectedCategory(tab.id)}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all shrink-0 cursor-pointer ${
                          isActive
                            ? 'bg-[#540225] text-white shadow-xs'
                            : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200/80'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`text-[11px] px-1.5 py-0.2 rounded-full font-mono tabular-nums ${
                            isActive ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Right Controls: Search & Date Range Presets */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="relative sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search actor, target, course..."
                      className="w-full h-9 pl-8 pr-7 bg-slate-50 hover:bg-slate-100/70 focus:bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#540225]/20 focus:border-[#540225] transition-all"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="sm:min-w-[210px]">
                    <CustomSelect
                      value={dateRange}
                      onChange={(val) => setDateRange(val as AuditDateRange)}
                      options={dateRangeOptions}
                      placeholder="Select date range..."
                      searchable={false}
                      triggerClassName="h-9 text-xs font-semibold text-slate-700"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Formal Chronological Audit Table with Global Sorting & Pagination */}
            <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 text-slate-500 uppercase tracking-wider text-[11px] font-semibold border-b border-slate-200">
                      <SortableHeader
                        label="Timestamp"
                        sortKey="created_at"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap"
                      />
                      <SortableHeader
                        label="Performed By (Actor)"
                        sortKey="actor_name"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap"
                      />
                      <SortableHeader
                        label="Event Type"
                        sortKey="event_type"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap"
                      />
                      <SortableHeader
                        label="Target / Entity"
                        sortKey="target_label"
                        sortConfig={sortConfig}
                        onSort={requestSort}
                        className="py-3.5 px-4 whitespace-nowrap"
                      />
                      <th className="py-3.5 px-4 font-semibold uppercase tracking-wider">
                        Change Summary (Visual Diff)
                      </th>
                      <th className="py-3.5 px-4 font-semibold uppercase tracking-wider text-right">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {loading ? (
                      <tr>
                        <td colSpan={6} className="py-16 text-center text-slate-400">
                          <div className="flex flex-col items-center justify-center gap-2">
                            <RefreshCw className="w-5 h-5 animate-spin text-[#540225]" />
                            <p className="text-xs font-semibold text-slate-600">Loading audit records...</p>
                          </div>
                        </td>
                      </tr>
                    ) : paginatedLogs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-16 text-center text-slate-400">
                          <div className="flex flex-col items-center justify-center gap-2 max-w-sm mx-auto">
                            <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-400 mb-1">
                              <ShieldCheck className="w-6 h-6" />
                            </div>
                            <h3 className="font-bold text-sm text-slate-800">No Audit Events Found</h3>
                            <p className="text-xs text-slate-500">
                              {searchQuery || selectedCategory !== 'ALL' || dateRange !== 'all'
                                ? 'No events matched your current filter criteria. Try clearing search or expanding the date range.'
                                : 'No audit entries have been recorded yet.'}
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      paginatedLogs.map((log) => {
                        const { date, time } = formatAuditTimestamp(log.created_at);
                        const eventConfig = getEventTypeConfig(log.action, log.entity_type);
                        const roleLabel = formatActorRoleLabel(log.actor_role);
                        const roleBadge = getActorRoleBadgeClass(log.actor_role);
                        const target = formatAuditTargetLabel(log);

                        return (
                          <tr
                            key={log.id}
                            className="hover:bg-slate-50/80 transition-colors group align-middle"
                          >
                            {/* 1. TIMESTAMP */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="flex flex-col leading-tight">
                                <span className="font-bold text-slate-900 text-xs">{date}</span>
                                <span className="font-mono text-[11px] text-slate-400 mt-0.5 tracking-tight tabular-nums">
                                  {time}
                                </span>
                              </div>
                            </td>

                            {/* 2. PERFORMED BY (ACTOR) */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-full bg-[#0b1c30] text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                                  {getInitials(log.actor_name)}
                                </div>
                                <div className="flex flex-col leading-tight">
                                  <span className="font-bold text-slate-900 truncate max-w-[165px]">
                                    {log.actor_name}
                                  </span>
                                  <div className="mt-0.5">
                                    <span
                                      className={`inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold ${roleBadge}`}
                                    >
                                      {roleLabel}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* 3. EVENT TYPE */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] border ${eventConfig.badgeClass}`}
                              >
                                {eventConfig.label}
                              </span>
                            </td>

                            {/* 4. TARGET / ENTITY (Concise label + controlled 2-line wrap + full hover title) */}
                            <td className="py-3.5 px-4 max-w-[230px]">
                              <div className="flex flex-col leading-snug" title={target.full}>
                                <span className="font-bold text-slate-900 text-xs line-clamp-2 break-words">
                                  {target.display}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono capitalize mt-0.5">
                                  {log.entity_type.replace(/_/g, ' ')}
                                </span>
                              </div>
                            </td>

                            {/* 5. CHANGE SUMMARY (VISUAL DIFF) */}
                            <td className="py-3.5 px-4">
                              <div className="max-w-md">{renderVisualSummary(log)}</div>
                            </td>

                            {/* 6. ACTION: Inspect button opening unmodified AuditInspectModal */}
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleOpenInspect(log)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-all cursor-pointer hover:border-slate-300"
                              >
                                <Eye className="w-3.5 h-3.5 text-slate-500" />
                                <span>Inspect</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Footer — automatically hidden when filtered results equal 0 */}
              {!loading && sortedLogs.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between px-5 py-3.5 bg-slate-50/80 border-t border-slate-200 gap-3 text-xs text-slate-500">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span>
                      Showing{' '}
                      <span className="font-bold text-slate-800 tabular-nums">
                        {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, sortedLogs.length)}
                      </span>{' '}
                      of{' '}
                      <span className="font-bold text-slate-800 tabular-nums">
                        {sortedLogs.length}
                      </span>{' '}
                      audit events
                    </span>

                    <div className="inline-flex items-center gap-1 border-l border-slate-200 pl-3">
                      <span className="text-[11px] text-slate-400">Rows:</span>
                      {([25, 50] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => {
                            setPageSize(sz);
                            setCurrentPage(1);
                          }}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                            pageSize === sz
                              ? 'bg-[#540225] text-white'
                              : 'text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={safePage === 1}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Previous</span>
                    </button>

                    <div className="flex items-center gap-1">
                      {pageNumbers.map((p, idx) => {
                        if (p === '...') {
                          return (
                            <span key={`dots-${idx}`} className="px-2 py-1 text-slate-400">
                              …
                            </span>
                          );
                        }
                        const isCurrent = p === safePage;
                        return (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setCurrentPage(p as number)}
                            className={`w-7 h-7 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums ${
                              isCurrent
                                ? 'bg-[#540225] text-white shadow-2xs'
                                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {p}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage === totalPages}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Inspect Modal (untouched) */}
      <AuditInspectModal
        log={selectedLog}
        isOpen={isInspectOpen}
        onClose={() => {
          setIsInspectOpen(false);
          setSelectedLog(null);
        }}
      />
    </div>
  );
}
