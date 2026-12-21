'use client';

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Search, ChevronLeft, ChevronRight, AlertCircle, Eye } from 'lucide-react';
import { TeacherLog, UniversityUser } from '@/types/database';
import { RequestDetailsModal, RequestDetailsClaim } from '@/components/modals/RequestDetailsModal';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { useTableSort } from '@/hooks/useTableSort';

interface TeacherLogsTableProps {
  logs: TeacherLog[];
  teacher?: UniversityUser;
}

export function TeacherLogsTable({ logs, teacher }: TeacherLogsTableProps) {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedDetailClaim, setSelectedDetailClaim] = useState<RequestDetailsClaim | null>(null);
  const pageSize = 8;

  // Exclude obsolete EXPIRED rows and reset pagination whenever cycle/logs change
  const visibleLogs = useMemo(() => logs.filter((l) => l.status !== 'EXPIRED'), [logs]);

  useEffect(() => {
    setCurrentPage(1);
  }, [logs]);

  // Counts
  const counts = useMemo(() => {
    return {
      all: visibleLogs.length,
      pending: visibleLogs.filter((l) => l.status === 'PENDING' || l.status === 'PENDING_HOD_APPROVAL').length,
      approved: visibleLogs.filter((l) => l.status === 'APPROVED').length,
      rejected: visibleLogs.filter((l) => l.status === 'REJECTED').length,
    };
  }, [visibleLogs]);

  const existingRequestsForModal = useMemo(
    () =>
      logs.map((l) => ({
        id: l.id,
        teacher_id: l.teacherId || teacher?.id,
        date: l.rawDate || l.date,
        hours: l.duration,
        status: l.rawStatus || l.status,
      })),
    [logs, teacher?.id]
  );

  const toClaimDetails = (log: TeacherLog): RequestDetailsClaim => ({
    id: log.id,
    teacher_id: log.teacherId || teacher?.id,
    submitted_by_id: log.submittedById,
    date: log.rawDate || log.date,
    payroll_cycle: log.payrollCycle || null,
    hours: log.duration,
    status: log.rawStatus || log.status,
    course_code: log.courseCode,
    course_activity:
      log.courseActivity ||
      `${log.courseCode}: ${log.courseTitle || log.deliverable}${log.courseStage ? ` (${log.courseStage})` : ''}`,
    session_type: log.sessionType || null,
    notes: log.notes ?? null,
    department: log.departmentName || teacher?.department?.name || null,
    department_id: log.departmentId || teacher?.department_id || null,
    is_special_condition: Boolean(log.isSpecialCondition),
    special_condition_reason: log.specialConditionReason || null,
    rejection_reason: log.rejectionReason || null,
    rejected_by_role: log.rejectedByRole || null,
    expiration_reason: log.expirationReason || null,
    expired_at: log.expiredAt || null,
    dean_approved_by: log.deanApprovedBy || null,
    dean_approved_at: log.deanApprovedAt || null,
    dean_endorsement_note: log.deanEndorsementNote || null,
    dean_approver: log.deanApprover || null,
    approved_at: log.approvedAt || null,
    created_at: log.created_at,
    teacher: teacher
      ? {
          id: teacher.id,
          name: teacher.name,
          email: teacher.email,
          role: teacher.role,
          roles: teacher.roles,
          managed_faculty_id: teacher.managed_faculty_id,
          academic_title: teacher.academic_title,
          max_weekly_hours: teacher.max_weekly_hours,
          department: teacher.department
            ? {
                id: teacher.department.id,
                name: teacher.department.name,
                code: teacher.department.code ?? undefined,
              }
            : log.departmentName
            ? { id: log.departmentId || '', name: log.departmentName }
            : null,
        }
      : null,
    submitted_by: log.submittedBy || {
      id: log.submittedById || '',
      name: log.submittedByName || log.loggedByName || 'Head of Department',
      email: '',
    },
  });

  // Filtered Logs
  const filteredLogs = useMemo(() => {
    return visibleLogs.filter((log) => {
      // Tab filter
      if (activeTab === 'APPROVED' && log.status !== 'APPROVED') return false;
      if (activeTab === 'PENDING' && log.status !== 'PENDING' && log.status !== 'PENDING_HOD_APPROVAL') return false;
      if (activeTab === 'REJECTED' && log.status !== 'REJECTED') return false;

      // Search
      if (!search.trim()) return true;
      const s = search.toLowerCase();
      return (
        (log.courseTitle || log.deliverable).toLowerCase().includes(s) ||
        log.courseCode.toLowerCase().includes(s) ||
        (log.submittedByName || log.loggedByName || '').toLowerCase().includes(s) ||
        log.submissionRef.toLowerCase().includes(s) ||
        log.date.toLowerCase().includes(s)
      );
    });
  }, [visibleLogs, activeTab, search]);

  const teacherSortComparators = useMemo(
    () => ({
      course: {
        accessor: (l: TeacherLog) => l.courseCode || '',
        type: 'string' as const,
      },
      hours: {
        accessor: (l: TeacherLog) => Number(l.duration),
        type: 'number' as const,
      },
      submittedBy: {
        accessor: (l: TeacherLog) => l.submittedByName || l.loggedByName || '',
        type: 'string' as const,
      },
      date: {
        accessor: (l: TeacherLog) => l.rawDate || l.date,
        tieBreaker: (l: TeacherLog) => l.created_at,
        type: 'date' as const,
      },
      status: {
        accessor: (l: TeacherLog) => {
          if (l.status === 'APPROVED') return 'Approved';
          if (l.status === 'REJECTED') return 'Rejected';
          if (l.status === 'EXPIRED') return 'Expired (Cycle Closed)';
          return 'Pending Review';
        },
        type: 'string' as const,
      },
    }),
    []
  );

  const teacherDefaultSort = useMemo(
    () => ({ key: 'date' as const, direction: 'desc' as const }),
    []
  );

  const handleSortPageReset = useCallback(() => {
    setCurrentPage(1);
  }, []);

  const {
    sortedData: sortedLogs,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: filteredLogs,
    defaultSort: teacherDefaultSort,
    comparators: teacherSortComparators,
    onSortChange: handleSortPageReset,
  });

  const totalPages = Math.ceil(sortedLogs.length / pageSize) || 1;
  const paginatedLogs = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedLogs.slice(start, start + pageSize);
  }, [sortedLogs, currentPage, pageSize]);

  const getCourseBadge = (code: string, color: string) => {
    switch (color) {
      case 'red':
        return (
          <span className="px-2 py-0.5 rounded-md text-[11px] font-bold font-mono bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
            {code}
          </span>
        );
      case 'amber':
        return (
          <span className="px-2 py-0.5 rounded-md text-[11px] font-bold font-mono bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
            {code}
          </span>
        );
      case 'blue':
        return (
          <span className="px-2 py-0.5 rounded-md text-[11px] font-bold font-mono bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
            {code}
          </span>
        );
      case 'purple':
      default:
        return (
          <span className="px-2 py-0.5 rounded-md text-[11px] font-bold font-mono bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
            {code}
          </span>
        );
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-xs border border-slate-100 overflow-hidden space-y-0">
      {/* Table Header Controls */}
      <div className="p-6 pb-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Search Input */}
        <div className="relative w-full md:w-auto">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search by course, session, or HoD..."
            className="w-full md:w-80 h-9 pl-8 pr-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white transition-all"
          />
        </div>

        {/* Filter Tabs (Standard TIU Burgundy Active Pill) */}
        <div className="inline-flex items-center flex-wrap gap-1.5 text-xs font-bold">
          <button
            type="button"
            onClick={() => {
              setActiveTab('ALL');
              setCurrentPage(1);
            }}
            className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
              activeTab === 'ALL'
                ? 'bg-[#540225] text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All ({counts.all})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('PENDING');
              setCurrentPage(1);
            }}
            className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
              activeTab === 'PENDING'
                ? 'bg-[#540225] text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Pending ({counts.pending})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('APPROVED');
              setCurrentPage(1);
            }}
            className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
              activeTab === 'APPROVED'
                ? 'bg-[#540225] text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Approved ({counts.approved})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('REJECTED');
              setCurrentPage(1);
            }}
            className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${
              activeTab === 'REJECTED'
                ? 'bg-[#540225] text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Rejected ({counts.rejected})
          </button>
        </div>
      </div>

      {/* Table Content */}
      <div className="w-full overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-100 bg-[#eff4ff]/40 text-[11px] uppercase tracking-wider text-slate-400 font-bold">
              <SortableHeader
                label="COURSE"
                sortKey="course"
                sortConfig={sortConfig}
                onSort={requestSort}
                className="py-3 px-6"
              />
              <SortableHeader
                label="HOURS BREAKDOWN"
                sortKey="hours"
                sortConfig={sortConfig}
                onSort={requestSort}
                className="py-3 px-6"
              />
              <SortableHeader
                label="SUBMITTED BY"
                sortKey="submittedBy"
                sortConfig={sortConfig}
                onSort={requestSort}
                className="py-3 px-6"
              />
              <SortableHeader
                label="CLASS DATE"
                sortKey="date"
                sortConfig={sortConfig}
                onSort={requestSort}
                className="py-3 px-6"
              />
              <SortableHeader
                label="STATUS"
                sortKey="status"
                sortConfig={sortConfig}
                onSort={requestSort}
                className="py-3 px-6"
              />
              <th className="py-3 px-6 text-right">ACTION</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {paginatedLogs.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-slate-400">
                  No extra hours requests found for the selected view.
                </td>
              </tr>
            ) : (
              paginatedLogs.map((log) => {
                const displayCourseTitle = (log.courseTitle || log.deliverable || '')
                  .replace(/\s*\((?:Stage\s*\d+|Postgraduate[^)]*)\)\s*/gi, '')
                  .trim() || 'Instructional Extra Session';

                return (
                <tr key={log.id} className="hover:bg-[#f8f9ff] transition-colors">
                  {/* Course */}
                  <td className="py-4 px-6 max-w-[280px]">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {getCourseBadge(log.courseCode, log.courseColor)}
                        <span className="font-bold text-[#0b1c30] truncate" title={displayCourseTitle}>
                          {displayCourseTitle}
                        </span>
                        {log.isSpecialCondition && (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-extrabold shadow-2xs"
                            title={log.specialConditionReason ? `Special Exception Authorization: ${log.specialConditionReason}` : 'Submitted under authorized over-cap special condition'}
                          >
                            ⚠️ Special Condition
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {log.submissionRef} • {log.sessionType || 'Session'}
                      </div>
                      {log.isSpecialCondition && log.specialConditionReason && (
                        <div className="text-[10px] text-amber-900 bg-amber-50/90 px-2 py-1 rounded-md border border-amber-200 leading-snug">
                          <span className="font-bold">Over-Cap Justification:</span> {log.specialConditionReason}
                        </div>
                      )}
                    </div>
                  </td>

                  {/* Hours Breakdown */}
                  <td className="py-4 px-6 whitespace-nowrap">
                    <div className="flex items-baseline gap-1.5">
                      <span className="font-bold text-[#721c3b] text-sm">
                        {log.durationFormatted}
                      </span>
                      <span className="text-[11px] text-slate-400 font-medium">claimed</span>
                    </div>
                  </td>

                  {/* Submitted By (HoD Name) */}
                  <td className="py-4 px-6 whitespace-nowrap">
                    <div className="flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-full bg-amber-50 text-amber-800 text-[10px] font-bold flex items-center justify-center border border-amber-200">
                        {(log.submittedByName || log.loggedByName || 'HD')
                          .split(' ')
                          .map((n) => n[0])
                          .join('')
                          .slice(0, 2)
                          .toUpperCase()}
                      </div>
                      <div className="flex flex-col">
                        <span className="font-semibold text-slate-800">
                          {log.submittedByName || log.loggedByName}
                        </span>
                        <span className="text-[10px] text-slate-400 font-medium">
                          Head of Department
                        </span>
                      </div>
                    </div>
                  </td>

                  {/* Class Date */}
                  <td className="py-4 px-6 whitespace-nowrap">
                    <div className="flex flex-col">
                      <span className="font-bold text-[#0b1c30]">{log.date}</span>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[11px] text-slate-400">{log.dayAndTime.split(',')[0]}</span>
                        {log.isPriorCycleClass && log.status !== 'REJECTED' && (
                          <span
                            className="inline-flex items-center text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 leading-none"
                            title={log.priorCycleLabel || 'Prior-cycle class settled in this billing cycle'}
                          >
                            Prior Cycle
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Status & Rejection Note */}
                  <td className="py-4 px-6">
                    <div className="flex flex-col gap-1 items-start max-w-[260px]">
                      {log.status === 'APPROVED' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 text-[11px] font-bold border border-emerald-200">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Approved
                        </span>
                      ) : log.status === 'REJECTED' ? (
                        <div className="space-y-1.5">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 text-[11px] font-bold border border-rose-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                            Rejected
                          </span>
                          {log.rejectionReason && (
                            <div className="px-2.5 py-1.5 rounded-lg bg-rose-50/80 border border-rose-200 text-[11px] text-rose-800 leading-snug flex items-start gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                              <div>
                                <span className="font-bold">Reason: </span>
                                <span>{log.rejectionReason}</span>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 text-[11px] font-bold border border-amber-200">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                          Pending Review
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Action (Flush-right View Details Eye Icon) */}
                  <td className="py-4 px-6 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => setSelectedDetailClaim(toClaimDetails(log))}
                        className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200 hover:border-slate-300 transition-all shadow-2xs cursor-pointer shrink-0"
                        title="View course stage, session notes, and status details"
                        aria-label="View Details"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <RequestDetailsModal
        isOpen={Boolean(selectedDetailClaim)}
        claim={selectedDetailClaim}
        onClose={() => setSelectedDetailClaim(null)}
        mode="general"
        existingRequests={existingRequestsForModal}
      />

      {/* Pagination Bar (Hidden when filtered table has 0 rows) */}
      {filteredLogs.length > 0 && (
        <div className="p-4 px-6 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <div>
            Showing <span className="font-semibold text-slate-800">{(currentPage - 1) * pageSize + 1}</span> to{' '}
            <span className="font-semibold text-slate-800">
              {Math.min(currentPage * pageSize, filteredLogs.length)}
            </span>{' '}
            of <span className="font-semibold text-slate-800">{filteredLogs.length}</span> recorded requests
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Previous
            </button>

            <span className="font-semibold text-slate-800 bg-slate-50 px-3 py-1 rounded-lg border border-slate-200 text-xs">
              Page {currentPage} of {totalPages}
            </span>

            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-40 transition-colors cursor-pointer"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
