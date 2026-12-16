'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { Timesheet } from '@/types/database';
import { createClient } from '@/lib/supabase/client';
import {
  Search,
  CheckCircle2,
  XCircle,
  CheckCheck,
  Eye,
  Send,
  RotateCcw,
} from 'lucide-react';
import { TimesheetDetailsModal } from './TimesheetDetailsModal';
import { getPriorCycleClassInfo } from '@/lib/utils';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { useTableSort } from '@/hooks/useTableSort';

interface HodTimesheetTableProps {
  timesheets: Timesheet[];
  onEdit: (timesheet: Timesheet) => void;
  onDelete: (id: string) => void;
  onResubmit?: (timesheet: Timesheet) => void;
}

interface CourseCatalogItem {
  code: string;
  name: string;
  stage: string;
  fullTitle: string;
}

// Built-in static catalog for instant resolution without network delay
const STATIC_COURSES: Record<string, CourseCatalogItem> = {
  DENT101: { code: 'DENT101', name: 'Dental Anatomy & Morphology', stage: 'Stage 1', fullTitle: 'DENT101: Dental Anatomy & Morphology (Stage 1)' },
  DENT105: { code: 'DENT105', name: 'Oral Biology & Histology', stage: 'Stage 1', fullTitle: 'DENT105: Oral Biology & Histology (Stage 1)' },
  DENT201: { code: 'DENT201', name: 'Operative Dentistry I', stage: 'Stage 2', fullTitle: 'DENT201: Operative Dentistry I (Stage 2)' },
  DENT206: { code: 'DENT206', name: 'Dental Materials & Technology', stage: 'Stage 2', fullTitle: 'DENT206: Dental Materials & Technology (Stage 2)' },
  DENT301: { code: 'DENT301', name: 'Oral Pathology & Diagnostics', stage: 'Stage 3', fullTitle: 'DENT301: Oral Pathology & Diagnostics (Stage 3)' },
  DENT305: { code: 'DENT305', name: 'Prosthodontics Pre-clinical', stage: 'Stage 3', fullTitle: 'DENT305: Prosthodontics Pre-clinical (Stage 3)' },
  DENT401: { code: 'DENT401', name: 'Periodontology & Oral Surgery', stage: 'Stage 4', fullTitle: 'DENT401: Periodontology & Oral Surgery (Stage 4)' },
  IT101: { code: 'IT101', name: 'Fundamentals of Information Technology', stage: 'Stage 1', fullTitle: 'IT101: Fundamentals of Information Technology (Stage 1)' },
  IT104: { code: 'IT104', name: 'Web Development Fundamentals', stage: 'Stage 1', fullTitle: 'IT104: Web Development Fundamentals (Stage 1)' },
  IT201: { code: 'IT201', name: 'Data Communications & Networking', stage: 'Stage 2', fullTitle: 'IT201: Data Communications & Networking (Stage 2)' },
  IT205: { code: 'IT205', name: 'Database Administration', stage: 'Stage 2', fullTitle: 'IT205: Database Administration (Stage 2)' },
  IT301: { code: 'IT301', name: 'Cloud Computing Infrastructure', stage: 'Stage 3', fullTitle: 'IT301: Cloud Computing Infrastructure (Stage 3)' },
  IT306: { code: 'IT306', name: 'Cybersecurity Fundamentals', stage: 'Stage 3', fullTitle: 'IT306: Cybersecurity Fundamentals (Stage 3)' },
  IT401: { code: 'IT401', name: 'Enterprise Network Architecture', stage: 'Stage 4', fullTitle: 'IT401: Enterprise Network Architecture (Stage 4)' },
  CE101: { code: 'CE101', name: 'Introduction to Computer Engineering', stage: 'Stage 1', fullTitle: 'CE101: Introduction to Computer Engineering (Stage 1)' },
  CE102: { code: 'CE102', name: 'Computer Programming I (C++)', stage: 'Stage 1', fullTitle: 'CE102: Computer Programming I (C++) (Stage 1)' },
  CE201: { code: 'CE201', name: 'Digital Logic Design & Systems', stage: 'Stage 2', fullTitle: 'CE201: Digital Logic Design & Systems (Stage 2)' },
  CE205: { code: 'CE205', name: 'Object-Oriented Programming (Java)', stage: 'Stage 2', fullTitle: 'CE205: Object-Oriented Programming (Java) (Stage 2)' },
  CE301: { code: 'CE301', name: 'Advanced Data Structures & Algorithms', stage: 'Stage 3', fullTitle: 'CE301: Advanced Data Structures & Algorithms (Stage 3)' },
  CE302: { code: 'CE302', name: 'Database Management Systems', stage: 'Stage 3', fullTitle: 'CE302: Database Management Systems (Stage 3)' },
  CE308: { code: 'CE308', name: 'Computer Networks & Protocols', stage: 'Stage 3', fullTitle: 'CE308: Computer Networks & Protocols (Stage 3)' },
  CE401: { code: 'CE401', name: 'Operating Systems & Architecture', stage: 'Stage 4', fullTitle: 'CE401: Operating Systems & Architecture (Stage 4)' },
  CE409: { code: 'CE409', name: 'Artificial Intelligence & Machine Learning', stage: 'Stage 4', fullTitle: 'CE409: Artificial Intelligence & Machine Learning (Stage 4)' },
};

export function HodTimesheetTable({
  timesheets,
  onEdit,
  onDelete,
  onResubmit,
}: HodTimesheetTableProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [selectedForDetails, setSelectedForDetails] = useState<Timesheet | null>(null);
  const [dynamicCourses, setDynamicCourses] = useState<Record<string, CourseCatalogItem>>({});

  // Fetch full courses and stages catalog from Supabase
  useEffect(() => {
    let isCancelled = false;
    async function loadCatalog() {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from('courses')
          .select('id, code, course_code, name, course_name, stage_id, stages:stages(name, level)');

        if (!error && data && !isCancelled) {
          const map: Record<string, CourseCatalogItem> = {};
          for (const item of data) {
            const code = (item.code || item.course_code || '').trim().toUpperCase();
            const name = (item.course_name || item.name || '').trim();
            const stageObj = (item as any).stages;
            const stageStr = stageObj?.name || (stageObj?.level ? `Stage ${stageObj.level}` : '');
            if (code) {
              map[code] = {
                code,
                name,
                stage: stageStr,
                fullTitle: `${code}: ${name}${stageStr ? ` (${stageStr})` : ''}`,
              };
            }
          }
          setDynamicCourses(map);
        }
      } catch (err) {
        console.error('[HodTimesheetTable] Error loading courses catalog:', err);
      }
    }

    loadCatalog();
    return () => {
      isCancelled = true;
    };
  }, []);

  // Helper: Resolve clean Course Title (omitting Stage from table cell; keeping Stage for modal)
  const resolveCourseInfo = (ts: Timesheet) => {
    const code = (ts.course_code || '').trim().toUpperCase();
    const matched = dynamicCourses[code] || STATIC_COURSES[code];

    if (matched) {
      return {
        code: matched.code,
        title: matched.name,
        stage: matched.stage,
        fullTitle: matched.fullTitle,
      };
    }

    // Fallback: Strip bracketed rejection tags and "(Stage X)" suffix from table display
    const raw = (ts.course_activity || ts.notes || 'Instructional Extra Session')
      .replace(/\[Rejected by (?:Dean|Coordinator|HoD):[^\]]*\]/gi, '')
      .trim();

    const stageMatch = raw.match(/\((Stage\s*\d+|Postgraduate[^)]*)\)/i);
    const cleanTitle =
      raw
        .replace(new RegExp(`^${code}:?\\s*`, 'i'), '')
        .replace(/\s*\((?:Stage\s*\d+|Postgraduate[^)]*)\)\s*/gi, '')
        .trim() || 'Instructional Extra Session';

    return {
      code: code || 'GEN',
      title: cleanTitle,
      stage: stageMatch ? stageMatch[1] : '',
      fullTitle: `${code || 'GEN'}: ${cleanTitle}${stageMatch ? ` (${stageMatch[1]})` : ''}`,
    };
  };

  // Deduplicate by id (preferring rows with joined teacher info) so realtime/optimistic races never duplicate keys
  const uniqueTimesheets = useMemo(() => {
    const byId = new Map<string, Timesheet>();
    for (const ts of timesheets) {
      if (!ts?.id) continue;
      const existing = byId.get(ts.id);
      if (!existing || (!existing.teacher && ts.teacher)) {
        byId.set(ts.id, ts);
      }
    }
    return Array.from(byId.values());
  }, [timesheets]);

  // Filter timesheets (sorting applied cleanly after filtering via useTableSort)
  const filtered = useMemo(() => {
    return uniqueTimesheets.filter((ts) => {
      // Status filter
      if (statusFilter === 'PENDING') {
        const isPending =
          ts.status === 'PENDING' ||
          ts.status === 'PENDING_DEAN' ||
          ts.status === 'PENDING_COORDINATOR' ||
          ts.status === 'PENDING_HOD_APPROVAL';
        if (!isPending) return false;
      } else if (statusFilter === 'APPROVED') {
        if (ts.status !== 'APPROVED' && ts.status !== 'PAID') {
          return false;
        }
      } else if (statusFilter === 'REJECTED') {
        if (ts.status !== 'REJECTED') {
          return false;
        }
      }

      // Search query
      if (search) {
        const q = search.toLowerCase();
        const teacherName = ts.teacher?.name?.toLowerCase() || '';
        const email = ts.teacher?.email?.toLowerCase() || '';
        const course = ts.course_code?.toLowerCase() || '';
        const notes = ts.notes?.toLowerCase() || '';
        const sessionType = ts.session_type?.toLowerCase() || '';
        const dept = ts.department?.toLowerCase() || '';

        return (
          teacherName.includes(q) ||
          email.includes(q) ||
          course.includes(q) ||
          notes.includes(q) ||
          sessionType.includes(q) ||
          dept.includes(q)
        );
      }

      return true;
    });
  }, [uniqueTimesheets, search, statusFilter]);

  const getWorkflowStatusLabel = (ts: Timesheet): string => {
    switch (ts.status) {
      case 'PENDING_DEAN':
        return 'Pending Dean Review';
      case 'PENDING_COORDINATOR':
        return 'Endorsed by Dean • Pending Coord.';
      case 'PENDING':
      case 'PENDING_HOD_APPROVAL':
        return 'Pending Review';
      case 'APPROVED':
        return 'Approved by Coordinator';
      case 'PAID':
        return 'Paid / Finalized';
      case 'REJECTED':
        return ts.rejected_by_role === 'DEAN' ? 'Rejected by Dean' : 'Rejected by Coordinator';
      default:
        return String(ts.status || '');
    }
  };

  const hodSortComparators = useMemo(
    () => ({
      staff: {
        accessor: (ts: Timesheet) => ts.teacher?.name || '',
        type: 'string' as const,
      },
      course: {
        accessor: (ts: Timesheet) => (ts.course_code || '').trim().toUpperCase(),
        type: 'string' as const,
      },
      hours: {
        accessor: (ts: Timesheet) => Number(ts.hours),
        type: 'number' as const,
      },
      date: {
        accessor: (ts: Timesheet) => ts.date,
        tieBreaker: (ts: Timesheet) => ts.created_at,
        type: 'date' as const,
      },
      created: {
        accessor: (ts: Timesheet) => ts.created_at || ts.date,
        tieBreaker: (ts: Timesheet) => ts.date,
        type: 'date' as const,
      },
      status: {
        accessor: (ts: Timesheet) => getWorkflowStatusLabel(ts),
        type: 'string' as const,
      },
    }),
    []
  );

  // Default sort: newest submission first (created_at descending) so freshly submitted prior-cycle claims appear immediately at the top
  const hodDefaultSort = useMemo(
    () => ({ key: 'created' as const, direction: 'desc' as const }),
    []
  );

  const {
    sortedData: sortedTimesheets,
    sortConfig,
    requestSort,
  } = useTableSort({
    data: filtered,
    defaultSort: hodDefaultSort,
    comparators: hodSortComparators,
  });

  // Counts
  const counts = useMemo(() => {
    const pending = uniqueTimesheets.filter(
      (t) =>
        t.status === 'PENDING' ||
        t.status === 'PENDING_DEAN' ||
        t.status === 'PENDING_COORDINATOR' ||
        t.status === 'PENDING_HOD_APPROVAL'
    ).length;
    const approved = uniqueTimesheets.filter(
      (t) => t.status === 'APPROVED' || t.status === 'PAID'
    ).length;
    const rejected = uniqueTimesheets.filter(
      (t) => t.status === 'REJECTED'
    ).length;

    return {
      all: uniqueTimesheets.length,
      pending,
      approved,
      rejected,
    };
  }, [uniqueTimesheets]);

  // Helper for status badge & real coordinator feedback
  const renderStatusBadge = (
    status: string,
    rejectionReason?: string | null,
    rejectedByRole?: string | null,
    ts?: Timesheet
  ) => {
    switch (status) {
      case 'PENDING_DEAN':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 text-[11px] font-bold border border-amber-300 shadow-2xs">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
            Pending Dean Review
          </span>
        );
      case 'PENDING_COORDINATOR': {
        const note = ts?.dean_endorsement_note || '';
        const isSelfSub =
          note.includes('Dean/HoD Self-Submission') ||
          Boolean(
            ts &&
              ts.submitted_by_id &&
              ts.teacher_id &&
              ts.submitted_by_id === ts.teacher_id &&
              !ts.dean_approved_by
          );
        const isAutoEndorsed = !isSelfSub && note.includes('Auto-endorsed');
        return (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shadow-2xs ${
              isSelfSub
                ? 'bg-purple-50 text-purple-900 border-purple-200'
                : 'bg-blue-50 text-blue-900 border-blue-200'
            }`}
            title={note || 'Endorsed by Dean • Pending Coordinator'}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isSelfSub ? 'bg-purple-600' : 'bg-blue-500'
              }`}
            />
            {isSelfSub
              ? 'Dean/HoD Self-Submission • Coord.'
              : isAutoEndorsed
              ? 'Auto-Endorsed (Dean) • Coord.'
              : 'Endorsed by Dean • Pending Coord.'}
          </span>
        );
      }
      case 'PENDING':
      case 'PENDING_HOD_APPROVAL':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 text-[11px] font-bold border border-amber-300 shadow-2xs">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
            Pending Review
          </span>
        );
      case 'APPROVED':
      case 'APPROVED_BY_HOD':
      case 'APPROVED_BY_COORDINATOR':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 text-[11px] font-bold border border-emerald-200 shadow-2xs">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Approved by Coordinator
          </span>
        );
      case 'REJECTED':
      case 'REJECTED_BY_HOD':
      case 'REJECTED_BY_COORDINATOR': {
        const feedback = rejectionReason && rejectionReason.trim().length > 0 ? rejectionReason.trim() : null;
        const isDeanRejection = rejectedByRole === 'DEAN';
        const roleLabel = isDeanRejection ? 'Dean' : 'Coordinator';
        return (
          <div className="flex flex-col gap-1 items-start text-left">
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 text-[11px] font-bold border border-rose-200 shadow-2xs cursor-help"
              title={feedback ? `${roleLabel} Feedback: ${feedback}` : `Request rejected by Academic ${roleLabel}.`}
            >
              <XCircle className="w-3.5 h-3.5 text-rose-600" />
              <span>Rejected by {roleLabel}</span>
            </span>
            {feedback && (
              <span
                className="text-[10px] text-rose-700 max-w-[210px] truncate font-medium bg-rose-50/70 px-2 py-0.5 rounded border border-rose-200"
                title={feedback}
              >
                Feedback: {feedback}
              </span>
            )}
          </div>
        );
      }
      case 'PAID':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-800 text-[11px] font-bold border border-indigo-200">
            <CheckCheck className="w-3.5 h-3.5 text-indigo-600" />
            Paid / Finalized
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px]">
            {status}
          </span>
        );
    }
  };

  // Helper for Course Tag color
  const getCourseBadgeColor = (code?: string | null) => {
    const c = (code || '').toUpperCase();
    if (c.includes('CS301') || c.includes('CS')) return 'bg-rose-50 text-[#721c3b] border-rose-200';
    if (c.includes('IT204') || c.includes('IT')) return 'bg-amber-50 text-amber-900 border-amber-200';
    if (c.includes('PHAR')) return 'bg-emerald-50 text-emerald-900 border-emerald-200';
    if (c.includes('DENT')) return 'bg-cyan-50 text-cyan-900 border-cyan-200';
    if (c.includes('FYP')) return 'bg-blue-50 text-blue-900 border-blue-200';
    return 'bg-purple-50 text-purple-900 border-purple-200';
  };

  return (
    <div className="space-y-4">
      {/* Table Top Filtration Bar */}
      <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search faculty name, course code, or notes..."
            className="w-full h-10 pl-9 pr-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white transition-all"
          />
        </div>

        {/* Status Filter Pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              statusFilter === 'ALL'
                ? 'bg-[#540225] text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All Submissions ({counts.all})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('PENDING')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              statusFilter === 'PENDING'
                ? 'bg-amber-600 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />
            Pending ({counts.pending})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('APPROVED')}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              statusFilter === 'APPROVED'
                ? 'bg-emerald-700 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
            Approved ({counts.approved})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('REJECTED')}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              statusFilter === 'REJECTED'
                ? 'bg-rose-700 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <XCircle className="w-3.5 h-3.5 text-rose-300" />
            Rejected ({counts.rejected})
          </button>
        </div>
      </div>

      {/* Outbox Table Card */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-100 overflow-hidden">
        {/* Table Header Summary */}
        <div className="p-4 px-6 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-[#540225]" />
            <h3 className="font-headline font-bold text-sm text-[#0b1c30]">
              Submitted Requests Tracking (Outbox)
            </h3>
          </div>

          <span className="text-xs text-slate-400 font-medium">
            Reviewed by Faculty Dean → Academic Coordinator
          </span>
        </div>

        {/* Sticky Table Wrapper */}
        <div className="w-full relative overflow-x-auto max-h-[720px]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#eff4ff] border-b border-slate-200 shadow-2xs">
              <tr className="text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                <SortableHeader
                  label="STAFF MEMBER"
                  sortKey="staff"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-6 whitespace-nowrap min-w-[200px]"
                />
                <SortableHeader
                  label="COURSE"
                  sortKey="course"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 whitespace-nowrap min-w-[240px]"
                />
                <SortableHeader
                  label="HOURS BREAKDOWN"
                  sortKey="hours"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 whitespace-nowrap min-w-[195px]"
                />
                <SortableHeader
                  label="DATE COMPLETED"
                  sortKey="date"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  className="py-3.5 px-4 whitespace-nowrap min-w-[130px]"
                />
                <SortableHeader
                  label={<>WORKFLOW STATUS &amp; ACTION</>}
                  sortKey="status"
                  sortConfig={sortConfig}
                  onSort={requestSort}
                  align="right"
                  className="py-3.5 px-6 whitespace-nowrap min-w-[240px] text-right"
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {sortedTimesheets.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-400">
                    No submitted request records found for this filter.
                  </td>
                </tr>
              ) : (
                sortedTimesheets.map((ts) => {
                  const teacher = ts.teacher;
                  const courseInfo = resolveCourseInfo(ts);
                  const initials = teacher?.name
                    ? teacher.name.split(' ').map((n) => n[0]).join('').slice(0, 2)
                    : 'FA';

                  return (
                    <tr key={ts.id} className="hover:bg-[#f8f9ff] transition-colors group">
                      {/* 1. Staff Member Avatar & Details */}
                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-3">
                          {teacher?.avatar_url ? (
                            <img
                              src={teacher.avatar_url}
                              alt={teacher.name}
                              className="w-9 h-9 rounded-full object-cover ring-2 ring-slate-100 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs ring-2 ring-blue-50 shrink-0">
                              {initials}
                            </div>
                          )}

                          <div className="flex flex-col min-w-0">
                            <span className="font-bold text-[#0b1c30] group-hover:text-[#540225] transition-colors truncate">
                              {teacher?.name || 'Faculty Member'}
                            </span>
                            <span className="text-[11px] text-slate-500 truncate">
                              {teacher?.academic_title || teacher?.role || 'Lecturer'} • {teacher?.email || 'faculty@tiu.edu.iq'}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* 2. Course (Clean course code badge + course title; stage remains inside details modal) */}
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="flex flex-col gap-1 max-w-[280px]">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border font-mono ${getCourseBadgeColor(
                                courseInfo.code
                              )}`}
                            >
                              {courseInfo.code}
                            </span>
                          </div>
                          <p
                            className="text-slate-800 font-semibold text-xs leading-snug line-clamp-2"
                            title={`${courseInfo.code}: ${courseInfo.title}`}
                          >
                            {courseInfo.title}
                          </p>
                        </div>
                      </td>

                      {/* 3. Hours Breakdown (Single-line session breakdown with freed horizontal space) */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex flex-col gap-0.5">
                          <span className="inline-block px-2.5 py-0.5 rounded-md bg-pink-50 text-[#540225] border border-pink-200 font-headline font-extrabold text-xs w-fit">
                            {Number(ts.hours).toFixed(1)} hrs total
                          </span>
                          {ts.session_type && (
                            <span className="text-[10px] text-slate-400 font-medium leading-tight whitespace-nowrap">
                              {ts.session_type}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 4. Date Completed */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {(() => {
                          const priorInfo = getPriorCycleClassInfo(ts.date, ts.payroll_cycle || null);
                          return (
                            <div className="flex flex-col items-start">
                              <span className="font-semibold text-slate-800">
                                {new Date(ts.date).toLocaleDateString('en-US', {
                                  month: 'short',
                                  day: '2-digit',
                                  year: 'numeric',
                                })}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {new Date(ts.date).toLocaleDateString('en-US', { weekday: 'short' })}
                              </span>
                              {priorInfo.isPriorCycle && (
                                <span
                                  className="inline-flex items-center mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-medium leading-none"
                                  title={`Class taught in prior cycle (${priorInfo.teachingCycleRange}) — queued for settlement in ${priorInfo.settlementCycleRange}`}
                                >
                                  Prior Cycle &bull; {priorInfo.shortDateLabel}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* 5. Workflow Status & Action (Resubmit beside flush-right View Details Eye icon) */}
                      <td className="py-3.5 px-6 text-right">
                        <div className="flex items-center justify-end gap-2 w-full">
                          {/* Status Badge & Feedback */}
                          <div className="text-left mr-auto shrink-0">
                            {renderStatusBadge(ts.status, ts.rejection_reason, ts.rejected_by_role, ts)}
                          </div>

                          {/* Resubmit Action for Rejected Claims */}
                          {ts.status === 'REJECTED' && onResubmit && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onResubmit(ts);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 hover:border-amber-300 text-xs font-bold transition-all shadow-2xs active:scale-95 cursor-pointer shrink-0"
                              title="Revise and resubmit this rejected claim"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                              <span>Resubmit</span>
                            </button>
                          )}

                          {/* Flush-right View Details Eye Button */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedForDetails(ts);
                            }}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200 hover:border-slate-300 transition-all shadow-2xs cursor-pointer shrink-0"
                            title="View submission details, stage, and notes"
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
      </div>

      {/* Timesheet Details Modal */}
      <TimesheetDetailsModal
        isOpen={!!selectedForDetails}
        timesheet={selectedForDetails}
        onClose={() => setSelectedForDetails(null)}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    </div>
  );
}
