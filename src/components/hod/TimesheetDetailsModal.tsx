'use client';

import React from 'react';
import {
  X,
  Calendar,
  Clock,
  BookOpen,
  FileText,
  CheckCircle2,
  XCircle,
  CheckCheck,
  Trash2,
  Edit2,
  Building2,
  Mail,
  GraduationCap,
  Send,
  UserCheck,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';
import { Timesheet } from '@/types/database';
import { isDeanUser, isDualDeanHod } from '@/lib/utils/roles';
import { ExpiredStatusBadge } from '@/components/ui/ExpiredStatusBadge';

interface TimesheetDetailsModalProps {
  timesheet: Timesheet | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit?: (timesheet: Timesheet) => void;
  onDelete?: (id: string) => void;
}

export function TimesheetDetailsModal({
  timesheet,
  isOpen,
  onClose,
  onEdit,
  onDelete,
}: TimesheetDetailsModalProps) {
  if (!isOpen || !timesheet) return null;

  const teacher = timesheet.teacher;
  const submitter = timesheet.submitted_by;
  const initials = teacher?.name
    ? teacher.name.split(' ').map((n) => n[0]).join('').slice(0, 2)
    : 'FA';

  const isSelfSubmission = Boolean(
    timesheet.submitted_by_id &&
      timesheet.teacher_id &&
      timesheet.submitted_by_id === timesheet.teacher_id
  );
  const isDeanHodSelfSubmission = Boolean(
    timesheet.dean_endorsement_note?.includes('Dean/HoD Self-Submission') ||
      (isSelfSubmission &&
        (isDualDeanHod(submitter) ||
          isDeanUser(submitter) ||
          isDualDeanHod(teacher) ||
          (timesheet.status === 'PENDING_COORDINATOR' && !timesheet.dean_approved_by && !timesheet.dean_approved_at)))
  );
  const isAutoEndorsedDean = Boolean(
    !isDeanHodSelfSubmission &&
      (timesheet.dean_endorsement_note?.includes('Auto-endorsed') ||
        (timesheet.dean_approved_by && timesheet.submitted_by_id && timesheet.dean_approved_by === timesheet.submitted_by_id && !isSelfSubmission))
  );

  const isPending =
    timesheet.status === 'PENDING' ||
    timesheet.status === 'PENDING_DEAN' ||
    timesheet.status === 'PENDING_COORDINATOR' ||
    timesheet.status === 'PENDING_HOD_APPROVAL';
  const isPaid = timesheet.status === 'PAID';

  const getCourseBadgeColor = (code?: string | null) => {
    const c = (code || '').toUpperCase();
    if (c.includes('CS301') || c.includes('CS')) return 'bg-rose-50 text-[#721c3b] border-rose-200';
    if (c.includes('IT204') || c.includes('IT')) return 'bg-amber-50 text-amber-900 border-amber-200';
    if (c.includes('FYP')) return 'bg-blue-50 text-blue-900 border-blue-200';
    return 'bg-purple-50 text-purple-900 border-purple-200';
  };

  const reviewSectionLabel = (() => {
    const status = timesheet.status as string;
    if (status === 'REJECTED' || status === 'REJECTED_BY_HOD' || status === 'REJECTED_BY_COORDINATOR') {
      return timesheet.rejected_by_role === 'DEAN'
        ? 'DEAN REVIEW STATUS (STAGE 1)'
        : 'COORDINATOR REVIEW STATUS (STAGE 2)';
    }
    if (status === 'PENDING_DEAN') return 'DEAN REVIEW STATUS (STAGE 1)';
    if (status === 'PENDING_COORDINATOR') return 'COORDINATOR REVIEW STATUS (STAGE 2)';
    if (status === 'APPROVED' || status === 'APPROVED_BY_HOD' || status === 'APPROVED_BY_COORDINATOR') {
      return 'FINAL APPROVAL STATUS';
    }
    if (status === 'PAID') return 'DISBURSAL STATUS';
    if (status === 'EXPIRED') return 'BILLING CYCLE CUTOFF STATUS';
    return 'WORKFLOW REVIEW STATUS';
  })();

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'PENDING_DEAN':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-900 text-xs font-bold border border-amber-300 shadow-2xs">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            Pending Dean Review
          </span>
        );
      case 'PENDING_COORDINATOR':
        return (
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border shadow-2xs ${
              isDeanHodSelfSubmission
                ? 'bg-purple-50 text-purple-900 border-purple-200'
                : 'bg-blue-50 text-blue-900 border-blue-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isDeanHodSelfSubmission ? 'bg-purple-600' : 'bg-blue-500'
              }`}
            />
            {isDeanHodSelfSubmission
              ? 'Dean/HoD Self-Submission • Pending Coord.'
              : isAutoEndorsedDean
              ? 'Auto-Endorsed (Faculty Dean) • Pending Coord.'
              : 'Endorsed by Dean • Pending Coordinator'}
          </span>
        );
      case 'PENDING':
      case 'PENDING_HOD_APPROVAL':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-900 text-xs font-bold border border-amber-300 shadow-2xs">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            Pending Review
          </span>
        );
      case 'APPROVED':
      case 'APPROVED_BY_HOD':
      case 'APPROVED_BY_COORDINATOR':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 text-xs font-bold border border-emerald-200 shadow-2xs">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            Approved by Coordinator
          </span>
        );
      case 'REJECTED':
      case 'REJECTED_BY_HOD':
      case 'REJECTED_BY_COORDINATOR': {
        const isDean = timesheet.rejected_by_role === 'DEAN';
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 text-rose-800 text-xs font-bold border border-rose-200 shadow-2xs">
            <XCircle className="w-4 h-4 text-rose-600" />
            {isDean ? 'Rejected by Dean' : 'Rejected by Coordinator'}
          </span>
        );
      }
      case 'PAID':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 text-indigo-800 text-xs font-bold border border-indigo-200">
            <CheckCheck className="w-4 h-4 text-indigo-600" />
            Paid / Finalized by Finance
          </span>
        );
      case 'EXPIRED':
        return (
          <ExpiredStatusBadge title={timesheet.expiration_reason || undefined} />
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-lg max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-50 via-white to-pink-50/20">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#540225]" />
              <h2 className="font-headline text-base sm:text-lg font-bold text-[#0b1c30] leading-tight">
                Extra Hours Request Details
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 leading-tight">
              Two-stage institutional review: Faculty Dean endorsement followed by Academic Coordinator approval.
            </p>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2. Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5">
          {/* Status & Hours Summary Card */}
          <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-100 flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                {reviewSectionLabel}
              </span>
              <div>{renderStatusBadge(timesheet.status)}</div>
            </div>

            <div className="text-right">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                Total Extra Hours
              </span>
              <span className="font-headline text-2xl font-bold text-[#540225] font-mono">
                {Number(timesheet.hours).toFixed(1)} hrs
              </span>
            </div>
          </div>

          {/* Special Condition Exception Warning */}
          {timesheet.is_special_condition && (
            <div className="p-3.5 rounded-2xl bg-amber-50/90 border-2 border-amber-300 text-xs space-y-1.5 shadow-2xs">
              <div className="flex items-center gap-2 text-amber-950 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-xs uppercase tracking-wide">
                  ⚠️ Special Exception &bull; Weekly Cap Override
                </span>
              </div>
              <p className="text-amber-900 leading-relaxed font-medium">
                This claim exceeds the faculty member&apos;s standard weekly instructional cap (
                <strong>
                  {teacher?.max_weekly_hours != null ? `${teacher.max_weekly_hours} hrs/week` : '8.0 hrs/week'}
                </strong>
                ) and requires special administrative authorization.
              </p>
              {timesheet.special_condition_reason && (
                <div className="pt-1.5 border-t border-amber-200/80">
                  <span className="text-[10px] uppercase font-bold text-amber-800 tracking-wider block mb-0.5">
                    HoD Justification Reason:
                  </span>
                  <div className="p-2 rounded-xl bg-white/80 border border-amber-200 text-amber-950 font-medium italic">
                    &ldquo;{timesheet.special_condition_reason}&rdquo;
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Stage 1 Dean Endorsement Indicator if completed */}
          {isDeanHodSelfSubmission && (
            <div className="p-3 rounded-xl bg-purple-50/80 border border-purple-200 text-xs text-purple-900 space-y-1">
              <span className="font-bold block">
                Dean/HoD Self-Submission: Stage 1 Skipped
              </span>
              <span className="text-[11px] text-purple-800 block leading-snug">
                Stage 1 Dean endorsement was bypassed so the Academic Coordinator reviews this self-submitted claim directly.
              </span>
            </div>
          )}
          {(timesheet.dean_approved_at || timesheet.dean_approved_by) && timesheet.status !== 'REJECTED' && (
            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 flex items-center justify-between text-xs text-blue-900">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="font-semibold">
                  {isAutoEndorsedDean
                    ? 'Auto-endorsed (Submitter is Faculty Dean)'
                    : timesheet.dean_endorsement_note || 'Stage 1: Faculty Dean Endorsed'}
                </span>
              </div>
              <span className="text-[11px] text-blue-700 font-mono">
                {timesheet.dean_approved_at
                  ? new Date(timesheet.dean_approved_at).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })
                  : 'Endorsed'}
              </span>
            </div>
          )}

          {/* Submitter & Beneficiary Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Faculty Beneficiary */}
            <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80 space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <GraduationCap className="w-3.5 h-3.5 text-slate-500" />
                Faculty Member
              </span>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-800 flex items-center justify-center font-bold text-xs shrink-0">
                  {initials}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#0b1c30] truncate">
                    {teacher?.name || 'Department Faculty'}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {teacher?.email || 'faculty@tiu.edu.iq'}
                  </div>
                </div>
              </div>
            </div>

            {/* Submitter HoD */}
            <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80 space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Send className="w-3.5 h-3.5 text-[#540225]" />
                Submitted By (HoD)
              </span>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-pink-100 text-[#540225] flex items-center justify-center font-bold text-xs shrink-0">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#0b1c30] truncate">
                    {submitter?.name || 'Head of Department'}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {submitter?.email || 'hod@tiu.edu.iq'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Course & Date Information */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                Course &amp; Session Type
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold border font-mono ${getCourseBadgeColor(
                  timesheet.course_code
                )}`}
              >
                {timesheet.course_code || 'GEN'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              {(() => {
                const rawActivity = timesheet.course_activity || '';
                const code = (timesheet.course_code || '').trim().toUpperCase();
                const stageMatch = rawActivity.match(/\((Stage\s*\d+|Postgraduate[^)]*)\)/i);
                const courseTitleClean =
                  rawActivity
                    .replace(new RegExp(`^${code}:?\\s*`, 'i'), '')
                    .replace(/\s*\((?:Stage\s*\d+|Postgraduate[^)]*)\)\s*/gi, '')
                    .trim() || timesheet.session_type || 'Instructional Course';

                return (
                  <>
                    <div className="space-y-0.5">
                      <span className="text-slate-400 font-medium">Course Title:</span>
                      <p className="font-semibold text-slate-800">{courseTitleClean}</p>
                    </div>
                    <div className="space-y-0.5">
                      <span className="text-slate-400 font-medium">Academic Stage:</span>
                      <p className="font-semibold text-slate-800">{stageMatch ? stageMatch[1] : 'Not specified'}</p>
                    </div>
                  </>
                );
              })()}

              <div className="space-y-0.5">
                <span className="text-slate-400 font-medium">Session Type:</span>
                <p className="font-semibold text-slate-800">
                  {timesheet.session_type || 'Instructional Extra Session'}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-slate-400 font-medium">Date Completed:</span>
                <p className="font-semibold text-slate-800">
                  {new Date(timesheet.date).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </p>
              </div>

              {timesheet.department && (
                <div className="space-y-0.5 col-span-2">
                  <span className="text-slate-400 font-medium">Department:</span>
                  <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    {timesheet.department}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Rejection Feedback */}
          {timesheet.status === 'REJECTED' && timesheet.rejection_reason && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-1.5">
              <span className="text-[10px] uppercase font-bold tracking-wider text-rose-700 flex items-center gap-1.5">
                <XCircle className="w-3.5 h-3.5 text-rose-600" />
                {timesheet.rejected_by_role === 'DEAN'
                  ? 'DEAN REJECTION FEEDBACK'
                  : 'COORDINATOR REJECTION FEEDBACK'}
              </span>
              <p className="text-xs text-rose-900 font-medium leading-relaxed">
                {timesheet.rejection_reason}
              </p>
              {timesheet.rejected_by_role !== 'DEAN' &&
                (timesheet.dean_approved_at || timesheet.dean_approved_by) && (
                  <div className="pt-1.5 mt-1 border-t border-rose-200/70 text-[10px] text-rose-600 font-medium">
                    Note: Stage 1 Dean endorsement was completed prior to Stage 2 Coordinator rejection.
                  </div>
                )}
            </div>
          )}

          {/* Expired (Cycle Closed) Neutral Info Banner */}
          {timesheet.status === 'EXPIRED' && (
            <div className="p-3.5 rounded-xl bg-slate-100/90 border border-slate-300 space-y-1">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-700 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                Expired (Cycle Closed) &bull; Actions Locked
              </span>
              <p className="text-xs text-slate-700 font-medium leading-relaxed">
                {timesheet.expiration_reason ||
                  'This claim expired because its billing cycle closed prior to final approval and cannot be resubmitted or rolled over into the new cycle.'}
              </p>
              {timesheet.expired_at && (
                <div className="pt-1 text-[10px] text-slate-500 font-mono">
                  Closed on {new Date(timesheet.expired_at).toLocaleString()}
                </div>
              )}
            </div>
          )}

          {/* Previous Coordinator Rejection History if resubmitted and currently in review */}
          {(timesheet.was_rejected_by_coordinator || timesheet.previous_coordinator_rejection_reason) &&
            timesheet.status !== 'REJECTED' && (
              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900 space-y-1">
                <span className="text-[10px] uppercase font-bold tracking-wider text-amber-800 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                  Previous Coordinator Rejection History
                </span>
                <p className="text-[11px] text-amber-950 font-medium">
                  {timesheet.previous_coordinator_rejection_reason ||
                    'This claim was revised and resubmitted following coordinator review.'}
                </p>
              </div>
            )}

          {/* Notes & Activity Description */}
          <div className="space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-bold flex items-center gap-1">
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              Activity Details &amp; Notes
            </span>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 leading-relaxed">
              {timesheet.notes || timesheet.course_activity || 'No additional notes provided.'}
            </div>
          </div>

          {/* Audit Timestamp */}
          <div className="text-[11px] text-slate-400 flex items-center justify-between px-1">
            <span>Submitted: {timesheet.created_at ? new Date(timesheet.created_at).toLocaleString() : 'N/A'}</span>
            <span className="font-mono text-[10px]">ID: {timesheet.id.slice(0, 8)}...</span>
          </div>
        </div>

        {/* 3. Pinned Bottom Footer Actions */}
        <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            {isPending && onEdit && (
              <button
                type="button"
                onClick={() => {
                  onEdit(timesheet);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold transition-all cursor-pointer shadow-2xs"
              >
                <Edit2 className="w-3.5 h-3.5 text-slate-500" />
                <span>Edit Request</span>
              </button>
            )}

            {isPending && onDelete && (
              <button
                type="button"
                onClick={() => {
                  onDelete(timesheet.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold transition-all cursor-pointer shadow-2xs"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                <span>Delete</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold transition-all cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
