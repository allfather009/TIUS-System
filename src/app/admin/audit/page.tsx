'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { useSession } from '@/lib/context/SessionContext';
import {
  AuditCategory,
  AuditKpiMetrics,
  AuditLog,
} from '@/types/database';
import {
  fetchAuditLogs,
  exportAuditLogsToCsv,
  formatAuditTimestamp,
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
  CheckCircle2,
  UserCheck,
  Coins,
  Search,
  Download,
  Calendar,
  Filter,
  Eye,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Clock,
  Layers,
  FileText,
} from 'lucide-react';

export default function AuditLogsPage() {
  const { user, role, isSuperAdmin, hasPermission, activeViewLabel } = useSession();
  const activeRole = role || 'TEACHER';

  // Strict clearance check
  const isAuthorized =
    isSuperAdmin ||
    activeRole === 'SUPER_ADMIN' ||
    activeRole === 'IT_ADMIN' ||
    hasPermission?.('can_audit_logs') ||
    user?.custom_permissions?.['can_audit_logs'] === true;

  // Filter States
  const [selectedCategory, setSelectedCategory] = useState<AuditCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateRange, setDateRange] = useState<'all' | 'today' | '7d' | '30d'>('all');

  // Data States
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [metrics, setMetrics] = useState<AuditKpiMetrics>(EMPTY_AUDIT_METRICS);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  // Inspect Modal State
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);
  const [isInspectOpen, setIsInspectOpen] = useState(false);

  // Debounced search ref
  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Load audit data
  const loadData = useCallback(
    async (showSilentLoading = false) => {
      try {
        if (!showSilentLoading) setLoading(true);
        else setIsRefreshing(true);

        const res = await fetchAuditLogs({
          category: selectedCategory,
          search: searchQuery,
          dateRange,
        });

        setLogs(res.logs);
        setMetrics(res.metrics);
      } catch (err) {
        console.error('[Audit Page] Failed to load audit logs:', err);
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [selectedCategory, searchQuery, dateRange]
  );

  useEffect(() => {
    loadData();
    setCurrentPage(1);
  }, [loadData]);

  // Realtime listener with 300ms debounce
  useEffect(() => {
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
  }, [loadData]);

  // Pagination calculations
  const totalPages = Math.max(1, Math.ceil(logs.length / pageSize));
  const paginatedLogs = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return logs.slice(startIndex, startIndex + pageSize);
  }, [logs, currentPage, pageSize]);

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

  // Render visual summary diff chips
  const renderVisualSummary = (summary?: string) => {
    if (!summary) return <span className="text-slate-400 font-mono text-xs">—</span>;

    // Check if summary contains arrow transitions like "Role: TEACHER → COORDINATOR"
    if (summary.includes('→')) {
      const parts = summary.split(/[;|]/);
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          {parts.map((p, idx) => {
            const trimmed = p.trim();
            if (trimmed.includes('→')) {
              const [before, after] = trimmed.split('→').map((s) => s.trim());
              return (
                <span key={idx} className="inline-flex items-center gap-1 text-xs">
                  <code className="bg-slate-100 text-slate-800 border border-slate-200/60 px-1.5 py-0.5 rounded font-mono text-[11px]">
                    {before}
                  </code>
                  <ArrowRight className="w-3 h-3 text-slate-400 inline shrink-0" />
                  <code className="bg-emerald-50 text-emerald-800 border border-emerald-200/60 px-1.5 py-0.5 rounded font-mono text-[11px] font-bold">
                    {after}
                  </code>
                </span>
              );
            }
            return (
              <span key={idx} className="text-xs text-slate-700 font-medium">
                {trimmed}
              </span>
            );
          })}
        </div>
      );
    }

    return (
      <span className="text-xs font-medium text-slate-800 leading-snug">
        {summary}
      </span>
    );
  };

  // Generate windowed page numbers
  const pageNumbers = useMemo(() => {
    const pages: (number | string)[] = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      if (currentPage <= 4) {
        pages.push(1, 2, 3, 4, 5, '...', totalPages);
      } else if (currentPage >= totalPages - 3) {
        pages.push(1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages);
      } else {
        pages.push(1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages);
      }
    }
    return pages;
  }, [currentPage, totalPages]);

  // Access Denied Screen
  if (role && !isAuthorized) {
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
                You do not possess the required clearance (<code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">can_audit_logs</code>) to view administrative audit trails.
              </p>
              <Link
                href="/admin/roles"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-md"
              >
                Return to User Directory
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
          breadcrumbPage="Audit &amp; Compliance Logs"
          activeViewLabel={activeViewLabel}
        />

        <main className="flex-1 w-full pt-20 pb-16 px-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto space-y-7">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h1 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30] tracking-tight">
                  Executive Audit &amp; Compliance Log
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-3xl">
                  Immutable university record tracking workflow approvals, faculty governance modifications, academic rate adjustments, and structural shifts.
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => exportAuditLogsToCsv(logs)}
                  disabled={logs.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0b1c30] hover:bg-[#1a3150] text-white text-xs font-bold transition-all shadow-sm hover:shadow cursor-pointer disabled:opacity-50 active:scale-95"
                >
                  <Download className="w-3.5 h-3.5 text-amber-300" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* 2. Top KPI Summary Cards (4 Cards) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Total Audit Events */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Total Audit Events
                  </span>
                  <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5 text-[#540225]" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30]">
                    {metrics.totalEvents}
                  </span>
                  <span className="text-xs text-slate-400 font-medium">Logged</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Immutable chronological records</p>
              </div>

              {/* Card 2: Workflow Decisions */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Workflow Decisions
                  </span>
                  <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30]">
                    {metrics.workflowDecisions}
                  </span>
                  <span className="text-xs text-emerald-700 font-semibold">Decisions</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Submissions, approvals &amp; rejections</p>
              </div>

              {/* Card 3: Role & Cap Modifications */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Role &amp; Cap Modifications
                  </span>
                  <div className="w-9 h-9 rounded-lg bg-[#540225]/10 text-[#540225] flex items-center justify-center">
                    <UserCheck className="w-5 h-5" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30]">
                    {metrics.roleModifications}
                  </span>
                  <span className="text-xs text-[#540225] font-semibold">Governance</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Role changes, weekly caps &amp; titles</p>
              </div>

              {/* Card 4: Financial & Rate Changes */}
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Financial &amp; Rate Changes
                  </span>
                  <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                    <Coins className="w-5 h-5" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-headline text-2xl sm:text-3xl font-extrabold text-[#0b1c30]">
                    {metrics.financialChanges}
                  </span>
                  <span className="text-xs text-amber-800 font-semibold">Rate Events</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Academic rates &amp; currency ratio updates</p>
              </div>
            </div>

            {/* 3. Filter Bar & Controls */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-4 shadow-xs space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                {/* Category Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                  {[
                    { id: 'ALL', label: 'All Events', count: metrics.totalEvents },
                    { id: 'WORKFLOW', label: 'Timesheet Workflow', count: metrics.workflowDecisions },
                    { id: 'GOVERNANCE', label: 'Roles & Caps', count: metrics.roleModifications },
                    { id: 'FINANCE', label: 'Finance & Rates', count: metrics.financialChanges },
                  ].map((tab) => {
                    const isActive = selectedCategory === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSelectedCategory(tab.id as AuditCategory)}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all shrink-0 cursor-pointer ${
                          isActive
                            ? 'bg-[#540225] text-white shadow-xs'
                            : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200/70'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`text-[11px] px-1.5 py-0.2 rounded-full font-mono ${
                            isActive ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Right controls: Search & Date Range */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  {/* Search Input */}
                  <div className="relative min-w-[260px] sm:w-72">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search actor, target, course..."
                      className="w-full pl-9 pr-3 py-2 bg-slate-50 hover:bg-slate-100/70 focus:bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#540225]/30 focus:border-[#540225] transition-all"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {/* Date Filter Dropdown */}
                  <div className="relative inline-flex items-center">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                    <select
                      value={dateRange}
                      onChange={(e) => setDateRange(e.target.value as any)}
                      aria-label="Filter audit logs by date range"
                      className="pl-8 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#540225]/30 cursor-pointer appearance-none transition-all"
                    >
                      <option value="all">All Time</option>
                      <option value="today">Today</option>
                      <option value="7d">Last 7 Days</option>
                      <option value="30d">Last 30 Days</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Formal Chronological Audit Table */}
            <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 text-slate-500 uppercase tracking-wider text-[11px] font-bold border-b border-slate-200">
                      <th className="py-3.5 px-4 font-bold">Timestamp</th>
                      <th className="py-3.5 px-4 font-bold">Performed By (Actor)</th>
                      <th className="py-3.5 px-4 font-bold">Event Type</th>
                      <th className="py-3.5 px-4 font-bold">Target / Entity</th>
                      <th className="py-3.5 px-4 font-bold">Change Summary (Visual Diff)</th>
                      <th className="py-3.5 px-4 font-bold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {loading ? (
                      <tr>
                        <td colSpan={6} className="py-16 text-center text-slate-400">
                          <div className="flex flex-col items-center justify-center gap-2">
                            <RefreshCw className="w-6 h-6 animate-spin text-[#540225]" />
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
                                ? 'No events matched your current filter criteria. Try clearing search or selecting "All Time".'
                                : 'No audit entries have been recorded yet.'}
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      paginatedLogs.map((log) => {
                        const { date, time } = formatAuditTimestamp(log.created_at);
                        const eventConfig = getEventTypeConfig(log.action);
                        const roleBadge = getActorRoleBadgeClass(log.actor_role);
                        const targetName =
                          log.details?.target_name ||
                          log.details?.course_code ||
                          (log.entity_type === 'system_setting'
                            ? 'University Settings'
                            : log.entity_type);

                        return (
                          <tr
                            key={log.id}
                            className="hover:bg-slate-50/80 transition-colors group align-middle"
                          >
                            {/* 1. TIMESTAMP: Formatted date on top, exact time in muted monospace below */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="flex flex-col leading-tight">
                                <span className="font-bold text-slate-900 text-xs">{date}</span>
                                <span className="font-mono text-[11px] text-slate-400 mt-0.5 tracking-tight">
                                  {time}
                                </span>
                              </div>
                            </td>

                            {/* 2. PERFORMED BY (ACTOR): Circular initials badge + Actor Name + Role badge */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-full bg-[#0b1c30] text-white font-bold text-[10px] flex items-center justify-center shrink-0 shadow-2xs">
                                  {getInitials(log.actor_name)}
                                </div>
                                <div className="flex flex-col leading-tight">
                                  <span className="font-bold text-slate-900 truncate max-w-[150px]">
                                    {log.actor_name}
                                  </span>
                                  <div className="mt-0.5">
                                    <span
                                      className={`inline-block px-1.5 py-0.2 rounded text-[10px] font-bold tracking-wider ${roleBadge}`}
                                    >
                                      {log.actor_role}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* 3. EVENT TYPE: Semantic pill badge */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] border shadow-2xs ${eventConfig.badgeClass}`}
                              >
                                {eventConfig.label}
                              </span>
                            </td>

                            {/* 4. TARGET / ENTITY: Affected user, course, or system setting in bold slate text */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="flex flex-col leading-tight">
                                <span className="font-bold text-slate-900 text-xs truncate max-w-[180px]">
                                  {targetName}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono capitalize">
                                  {log.entity_type.replace(/_/g, ' ')}
                                </span>
                              </div>
                            </td>

                            {/* 5. CHANGE SUMMARY (VISUAL DIFF): Render transitions with styled inline code chips */}
                            <td className="py-3.5 px-4">
                              <div className="max-w-md">
                                {renderVisualSummary(log.summary || log.details?.change_summary)}
                              </div>
                            </td>

                            {/* 6. ACTION: Subtle Inspect button opening side-by-side comparison modal */}
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleOpenInspect(log)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 shadow-2xs transition-all cursor-pointer hover:border-slate-300 active:scale-95"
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

              {/* Table Footer with Windowed Pagination */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between px-5 py-3.5 bg-slate-50/80 border-t border-slate-200 gap-3 text-xs text-slate-500">
                <div>
                  Showing{' '}
                  <span className="font-bold text-slate-800">
                    {logs.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}
                  </span>{' '}
                  to{' '}
                  <span className="font-bold text-slate-800">
                    {Math.min(currentPage * pageSize, logs.length)}
                  </span>{' '}
                  of <span className="font-bold text-slate-800">{logs.length}</span> audit events
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-2xs"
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
                      const isCurrent = p === currentPage;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setCurrentPage(p as number)}
                          className={`w-7 h-7 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            isCurrent
                              ? 'bg-[#540225] text-white shadow-xs'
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
                    disabled={currentPage === totalPages}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-2xs"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Inspect Modal */}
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
