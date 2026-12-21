'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Calendar,
  Clock,
  BookOpen,
  FileText,
  CheckCircle2,
  XCircle,
  GraduationCap,
  Building2,
  AlertTriangle,
  Send,
  UserCheck,
  Check,
  ShieldCheck,
  Award,
  Layers,
  Activity,
  TrendingUp,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  getUniversityWeekBounds,
  getActiveTIUPayrollCycle,
  getPriorCycleClassInfo,
  parsePayrollCycleKey,
} from '@/lib/utils';
import { isDeanUser, isDualDeanHod } from '@/lib/utils/roles';

export interface RequestDetailsClaim {
  id: string;
  teacher_id?: string;
  submitted_by_id?: string;
  hod_id?: string | null;
  date: string;
  hours: number;
  status: string;
  course_code?: string | null;
  course_activity?: string | null;
  session_type?: string | null;
  notes?: string | null;
  department?: string | null;
  department_id?: string | null;
  is_special_condition?: boolean | null;
  special_condition_reason?: string | null;
  rejection_reason?: string | null;
  rejected_by_role?: 'DEAN' | 'COORDINATOR' | null;
  dean_approved_by?: string | null;
  dean_approved_at?: string | null;
  dean_endorsement_note?: string | null;
  dean_approver?: {
    id: string;
    name: string;
    email: string;
    role?: string;
    roles?: string[];
    academic_title?: string | null;
  } | null;
  was_rejected_by_coordinator?: boolean | null;
  previous_coordinator_rejection_reason?: string | null;
  previous_coordinator_rejected_at?: string | null;
  billing_cycle_id?: string | null;
  payroll_cycle?: string | null;
  expiration_reason?: string | null;
  expired_at?: string | null;
  billing_cycle?: {
    id: string;
    cycle_name: string;
    start_date: string;
    end_date: string;
    status: string;
    closed_at?: string | null;
  } | null;
  created_at?: string;
  approved_at?: string | null;
  prior_approved_hours?: number;
  dynamic_weekly_total?: number;
  dynamic_exceeds_cap?: boolean;
  teacher?: {
    id: string;
    name: string;
    email: string;
    role?: string;
    roles?: string[];
    managed_faculty_id?: string | null;
    academic_title?: string | null;
    max_weekly_hours?: number | null;
    department?: {
      id: string;
      name: string;
      code?: string;
    } | null;
  } | null;
  submitted_by?: {
    id: string;
    name: string;
    email: string;
    role?: string;
    roles?: string[];
    managed_faculty_id?: string | null;
    academic_title?: string | null;
  } | null;
}

export interface RequestDetailsModalProps {
  claim: RequestDetailsClaim | null;
  isOpen: boolean;
  onClose: () => void;
  onEndorse?: (id: string) => void;
  onReject?: (claim: RequestDetailsClaim) => void;
  onApprove?: (id: string) => void;
  mode?: 'dean' | 'coordinator' | 'general';
  isActingLoading?: boolean;
  existingRequests?: Array<{
    id: string;
    teacher_id?: string;
    date: string;
    hours: number;
    status: string;
    teacher?: { id?: string } | null;
  }>;
}

export function RequestDetailsModal({
  claim,
  isOpen,
  onClose,
  onEndorse,
  onReject,
  onApprove,
  mode = 'dean',
  isActingLoading = false,
  existingRequests,
}: RequestDetailsModalProps) {
  const teacher = claim?.teacher;
  const submitter = claim?.submitted_by;
  const teacherId = claim?.teacher_id || teacher?.id;

  // Sunday-to-Saturday Academic Week bounds for the claim's date
  const weekBounds = useMemo(() => {
    if (!claim?.date) return getUniversityWeekBounds(new Date());
    return getUniversityWeekBounds(claim.date);
  }, [claim?.date]);

  // Track dynamic teacher cap if not present on teacher object
  const [dynamicCap, setDynamicCap] = useState<number | null>(null);
  const effectiveWeeklyCap =
    dynamicCap != null
      ? dynamicCap
      : teacher?.max_weekly_hours != null
        ? Number(teacher.max_weekly_hours)
        : 8.0;

  // Relevant approved/endorsed statuses based on workflow context:
  // - Dean review: Hours already endorsed to coordinator (PENDING_COORDINATOR), approved (APPROVED), or paid (PAID)
  // - Coordinator review: Hours already approved (APPROVED) or paid (PAID)
  const approvedStatuses = useMemo(() => {
    if (mode === 'dean' || claim?.status === 'PENDING_DEAN') {
      return ['PENDING_COORDINATOR', 'APPROVED', 'PAID'];
    }
    return ['APPROVED', 'PAID'];
  }, [mode, claim?.status]);

  // Immediate prior hours calculation from existingRequests prop (zero flash)
  const immediatePriorHours = useMemo(() => {
    if (!existingRequests || !teacherId || !claim) return null;
    return existingRequests
      .filter((r) => {
        if (r.id === claim.id) return false;
        const rTeacherId = r.teacher_id || r.teacher?.id;
        if (rTeacherId !== teacherId) return false;
        if (!approvedStatuses.includes(r.status)) return false;
        const rDate = typeof r.date === 'string' ? r.date.split('T')[0] : '';
        return rDate >= weekBounds.startDate && rDate <= weekBounds.endDate;
      })
      .reduce((sum, r) => sum + Number(r.hours || 0), 0);
  }, [existingRequests, teacherId, claim, weekBounds, approvedStatuses]);

  const [fetchedPriorHours, setFetchedPriorHours] = useState<number | null>(null);
  const [isLoadingWeekHours, setIsLoadingWeekHours] = useState<boolean>(false);

  // Live query for approved/endorsed hours for this teacher in the same week
  useEffect(() => {
    if (!isOpen || !claim || !teacherId) {
      setFetchedPriorHours(null);
      return;
    }

    const currentClaimId = claim.id;
    let isCancelled = false;
    setIsLoadingWeekHours(true);

    async function fetchWeeklyTally() {
      try {
        const supabase = createClient();

        // If teacher cap missing, fetch from users table
        if (teacher?.max_weekly_hours == null) {
          const { data: userRow } = await supabase
            .from('users')
            .select('max_weekly_hours')
            .eq('id', teacherId)
            .maybeSingle();
          if (!isCancelled && userRow?.max_weekly_hours != null) {
            setDynamicCap(Number(userRow.max_weekly_hours));
          }
        }

        // 1. Direct Supabase query filtering by currently approved/endorsed statuses
        const { data: records, error } = await supabase
          .from('timesheets')
          .select('id, hours, status')
          .eq('teacher_id', teacherId)
          .gte('date', weekBounds.startDate)
          .lte('date', weekBounds.endDate)
          .in('status', approvedStatuses);

        if (!isCancelled && !error && records) {
          const sum = records
            .filter((item) => item.id !== currentClaimId)
            .reduce((acc, item) => acc + Number(item.hours || 0), 0);
          setFetchedPriorHours(sum);
          return;
        }

        // 2. Fallback to /api/requests
        const res = await fetch(
          `/api/requests?teacher_id=${teacherId}&start_date=${weekBounds.startDate}&end_date=${weekBounds.endDate}`,
          { cache: 'no-store' }
        );
        if (res.ok) {
          const json = await res.json();
          if (!isCancelled && json.data) {
            const sum = json.data
              .filter(
                (item: any) =>
                  item.id !== currentClaimId && approvedStatuses.includes(item.status)
              )
              .reduce((acc: number, item: any) => acc + Number(item.hours || 0), 0);
            setFetchedPriorHours(sum);
          }
        }
      } catch (err) {
        console.error('[RequestDetailsModal] Error fetching weekly tally:', err);
      } finally {
        if (!isCancelled) setIsLoadingWeekHours(false);
      }
    }

    fetchWeeklyTally();
    return () => {
      isCancelled = true;
    };
  }, [isOpen, claim?.id, teacherId, weekBounds.startDate, weekBounds.endDate, teacher?.max_weekly_hours, approvedStatuses]);

  // Settlement payroll cycle (prefer stamped payroll_cycle, then billing_cycle for settled claims, then current active TIU cycle)
  const activeCycle = useMemo(() => {
    const parsedKey = parsePayrollCycleKey(claim?.payroll_cycle);
    if (parsedKey) {
      return {
        startDate: parsedKey.startDate,
        endDate: parsedKey.endDate,
        label: parsedKey.label,
      };
    }
    const rawStatus = String(claim?.status || '').toUpperCase();
    if ((rawStatus === 'APPROVED' || rawStatus === 'PAID') && claim?.billing_cycle?.start_date && claim?.billing_cycle?.end_date) {
      return {
        startDate: String(claim.billing_cycle.start_date).split('T')[0],
        endDate: String(claim.billing_cycle.end_date).split('T')[0],
        label: claim.billing_cycle.cycle_name,
      };
    }
    try {
      return getActiveTIUPayrollCycle();
    } catch {
      return null;
    }
  }, [claim?.payroll_cycle, claim?.billing_cycle, claim?.status]);

  // Prior-cycle class audit check (declared before early return to preserve Hooks order)
  const priorCycleInfo = useMemo(() => {
    const empty = {
      isPriorCycle: false,
      shortDateLabel: '',
      teachingCycleRange: '',
      settlementCycleRange: '',
      auditLabel: '',
    };
    if (!claim?.date) return empty;
    const rawStatus = String(claim.status || '').toUpperCase();
    const isInFlight =
      rawStatus === 'PENDING' ||
      rawStatus === 'PENDING_DEAN' ||
      rawStatus === 'PENDING_COORDINATOR';
    if (isInFlight) {
      const byActive = getPriorCycleClassInfo(claim.date, null);
      if (byActive.isPriorCycle) return byActive;
      if (claim.payroll_cycle && parsePayrollCycleKey(claim.payroll_cycle)) {
        const byStamped = getPriorCycleClassInfo(claim.date, claim.payroll_cycle);
        return byStamped.isPriorCycle ? byStamped : empty;
      }
      return empty;
    }
    // Approved/Paid or Rejected: only a genuine prior-cycle carryover if explicitly assigned
    // to a later payrollCycle than dateCompleted (never flag legacy historical rows with null payroll_cycle).
    if (claim.payroll_cycle && parsePayrollCycleKey(claim.payroll_cycle)) {
      const byStamped = getPriorCycleClassInfo(claim.date, claim.payroll_cycle);
      return byStamped.isPriorCycle ? byStamped : empty;
    }
    return empty;
  }, [claim?.date, claim?.payroll_cycle, claim?.status]);

  const formattedCycleRange = useMemo(() => {
    if (!activeCycle) return '';
    const monthNames = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    try {
      const [sY, sM, sD] = activeCycle.startDate.split('-').map(Number);
      const [eY, eM, eD] = activeCycle.endDate.split('-').map(Number);
      const sMonth = monthNames[sM - 1] || 'Nov';
      const eMonth = monthNames[eM - 1] || 'Nov';
      return `${sMonth} ${String(sD).padStart(2, '0')}, ${sY} – ${eMonth} ${String(eD).padStart(2, '0')}, ${eY}`;
    } catch {
      return activeCycle.label || `${activeCycle.startDate} – ${activeCycle.endDate}`;
    }
  }, [activeCycle]);

  if (!isOpen || !claim) return null;

  const thisRequestHours = Number(claim.hours || 0);
  const priorWeekHours =
    fetchedPriorHours !== null
      ? fetchedPriorHours
      : immediatePriorHours !== null
        ? immediatePriorHours
        : claim.prior_approved_hours != null
          ? Number(claim.prior_approved_hours)
          : 0;
  const isTerminalInactive = claim.status === 'REJECTED';
  const newWeeklyTotal = isTerminalInactive
    ? Number(priorWeekHours.toFixed(1))
    : Number((priorWeekHours + thisRequestHours).toFixed(1));
  const exceedsCap = !isTerminalInactive && newWeeklyTotal > effectiveWeeklyCap;
  const overageHours = exceedsCap ? Number((newWeeklyTotal - effectiveWeeklyCap).toFixed(1)) : 0;

  // Scaling math for the progress bar
  const maxScale = Math.max(effectiveWeeklyCap * 1.25, newWeeklyTotal, 1);
  const currentPercent = Math.min(100, (priorWeekHours / maxScale) * 100);
  const newPercent = Math.min(100 - currentPercent, (thisRequestHours / maxScale) * 100);
  const capPercent = Math.min(100, (effectiveWeeklyCap / maxScale) * 100);

  const initials = teacher?.name
    ? teacher.name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase()
    : 'FA';

  // Parse theoretical vs practical hours from session_type
  const sessionStr = claim.session_type || '';
  const theoMatch = sessionStr.match(/Theoretical\s*(?:Session)?\s*\((\d+(?:\.\d+)?)\s*h\)/i);
  const pracMatch = sessionStr.match(/Practical\s*(?:(?:\/|\+)?\s*Lab\s*)?(?:Session)?\s*\((\d+(?:\.\d+)?)\s*h\)/i);
  const parsedTheo = theoMatch ? Number(theoMatch[1]) : null;
  const parsedPrac = pracMatch ? Number(pracMatch[1]) : null;

  // Course & Stage extraction
  const rawActivity = claim.course_activity || '';
  let extractedCourseName = (claim as any).course?.title || '';
  let extractedStage = (claim as any).course?.stage || '';

  const stageMatch = (rawActivity || claim.notes || '').match(/\((Stage\s*\d+|Postgraduate[^)]*)\)/i);
  if (stageMatch && !extractedStage) {
    extractedStage = stageMatch[1];
  }

  if (!extractedCourseName) {
    if (rawActivity.includes(':')) {
      const afterColon = rawActivity.split(':')[1]?.trim() || '';
      extractedCourseName = afterColon.split('(')[0]?.split('•')[0]?.trim() || afterColon;
    } else if (rawActivity.includes('•')) {
      extractedCourseName = rawActivity.split('•')[0]?.trim() || rawActivity;
    } else if (rawActivity && rawActivity !== claim.notes) {
      extractedCourseName = rawActivity;
    }
  }

  // Strip any cycle/semester text from course name
  extractedCourseName = extractedCourseName
    .replace(/\s*[•\-]\s*Cycle\s+[^\n]+/gi, '')
    .replace(/\s*[•\-]\s*(?:Fall|Spring|Summer)\s+Semester\s+[^\n]+/gi, '')
    .replace(/\s*[•\-]\s*Active\s+Cycle[^\n]*/gi, '')
    .trim();

  // Activity notes cleanup:
  // If notes simply equals the auto-generated course string, check if there's custom text
  const isAutoString =
    claim.notes &&
    (claim.notes === claim.course_activity ||
      claim.notes.includes('• Cycle') ||
      claim.notes.includes('• Fall Semester') ||
      (claim.course_code && claim.notes.startsWith(claim.course_code.toUpperCase())));

  const customNotes =
    claim.notes && !isAutoString
      ? claim.notes
      : claim.notes && claim.notes.includes('•') && claim.notes.split('•').length > 2
        ? claim.notes.split('•').slice(2).join('•').trim()
        : null;

  // Clean HoD notes to display:
  const displayNotes =
    customNotes && customNotes.trim().length > 0
      ? customNotes.trim()
      : claim.notes && claim.notes.trim().length > 0 && !claim.notes.includes('Cycle') && !claim.notes.includes('Semester') && claim.notes !== claim.course_activity
        ? claim.notes.trim()
        : null;

  const isPendingDean = claim.status === 'PENDING_DEAN';
  const isPendingCoordinator = claim.status === 'PENDING_COORDINATOR' || claim.status === 'PENDING';

  const isSelfSubmission = Boolean(
    claim.submitted_by_id &&
    (claim.teacher_id || teacher?.id) &&
    claim.submitted_by_id === (claim.teacher_id || teacher?.id)
  );
  const isDeanHodSelfSubmission = Boolean(
    claim.dean_endorsement_note?.includes('Dean/HoD Self-Submission') ||
    (isSelfSubmission &&
      (isDualDeanHod(submitter as any) ||
        isDeanUser(submitter as any) ||
        isDualDeanHod(teacher as any) ||
        (claim.status === 'PENDING_COORDINATOR' && !claim.dean_approved_by && !claim.dean_approved_at)))
  );
  const isAutoEndorsedDean = Boolean(
    !isDeanHodSelfSubmission &&
    (claim.dean_endorsement_note?.includes('Auto-endorsed') ||
      (claim.dean_approved_by && claim.submitted_by_id && claim.dean_approved_by === claim.submitted_by_id && !isSelfSubmission))
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Modal Header */}
        <div className="shrink-0 px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-50 via-white to-pink-50/20">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#540225]" />
              <h2 className="font-headline text-base sm:text-lg font-bold text-slate-900 leading-tight">
                Extra Hours Claim Details
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 leading-tight">
              Two-stage institutional review: Faculty Dean endorsement &amp; Academic Coordinator approval.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close details modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2. Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {/* Top Status & Total Hours Header Card */}
          <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 flex items-center justify-between flex-wrap gap-3">
            <div className="space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Workflow Status
              </span>
              <div>
                {claim.status === 'PENDING_DEAN' && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-900 text-xs font-bold border border-amber-300 shadow-2xs">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                    Stage 1: Pending Dean Endorsement
                  </span>
                )}
                {claim.status === 'PENDING_COORDINATOR' && (
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border shadow-2xs ${isDeanHodSelfSubmission
                      ? 'bg-purple-50 text-purple-900 border-purple-200'
                      : 'bg-blue-50 text-blue-900 border-blue-200'
                      }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${isDeanHodSelfSubmission ? 'bg-purple-600' : 'bg-blue-500'
                        }`}
                    />
                    {isDeanHodSelfSubmission
                      ? 'Dean/HoD Self-Submission • Awaiting Coordinator'
                      : isAutoEndorsedDean
                        ? 'Stage 2: Auto-Endorsed (Faculty Dean) • Awaiting Coordinator'
                        : !claim.dean_approved_by && !claim.dean_approved_at
                          ? 'Stage 2: Direct to Coordinator • Awaiting Review'
                          : 'Stage 2: Endorsed by Dean • Awaiting Coordinator'}
                  </span>
                )}
                {claim.status === 'APPROVED' && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-800 text-xs font-bold border border-emerald-200 shadow-2xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Approved by Academic Coordinator
                  </span>
                )}
                {claim.status === 'PAID' && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 text-indigo-800 text-xs font-bold border border-indigo-200 shadow-2xs">
                    <ShieldCheck className="w-4 h-4 text-indigo-600" />
                    Finalized &amp; Paid (Cash Disbursed)
                  </span>
                )}
                {claim.status === 'REJECTED' && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 text-rose-800 text-xs font-bold border border-rose-200 shadow-2xs">
                    <XCircle className="w-4 h-4 text-rose-600" />
                    Rejected by {claim.rejected_by_role === 'DEAN' ? 'Faculty Dean' : 'Coordinator'}
                  </span>
                )}
                {!['PENDING_DEAN', 'PENDING_COORDINATOR', 'APPROVED', 'PAID', 'REJECTED'].includes(claim.status) && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">
                    {claim.status}
                  </span>
                )}
              </div>
            </div>

            <div className="text-right">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Total Claimed
              </span>
              <span className="font-headline text-2xl font-extrabold text-[#540225] font-mono">
                {Number(claim.hours).toFixed(1)} hrs
              </span>
            </div>
          </div>

          {/* Prior-Cycle Claim Formal Institutional Banner */}
          {priorCycleInfo.isPriorCycle && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold">
                  <Calendar className="w-3 h-3 text-slate-500" />
                  <span>Prior-Cycle Claim</span>
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  Settlement Cycle: {priorCycleInfo.settlementCycleRange}
                </span>
              </div>
              <p className="text-slate-600 leading-relaxed">
                <strong className="text-slate-800 font-semibold">Prior-Cycle Claim</strong> — Teaching date falls in the previous cycle ({priorCycleInfo.teachingCycleRange}); weekly hour caps are checked against that teaching week, and approved payout settles in{' '}
                <strong className="text-slate-800 font-semibold">{priorCycleInfo.settlementCycleRange}</strong> so closed archives remain sealed.
              </p>
            </div>
          )}

          {/* Dean/HoD Self-Submission Sole Reviewer Banner */}
          {isDeanHodSelfSubmission && (
            <div className="p-3.5 rounded-2xl bg-purple-50/90 border border-purple-200 text-xs space-y-1 shadow-2xs">
              <div className="flex items-center gap-2 text-purple-950 font-bold">
                <ShieldCheck className="w-4 h-4 text-purple-700 shrink-0" />
                <span className="uppercase tracking-wide">
                  Dean/HoD Self-Submission &bull; Coordinator Sole Reviewer
                </span>
              </div>
              <p className="text-purple-900 leading-relaxed font-medium">
                Stage 1 Faculty Dean endorsement was automatically skipped because the submitter (
                <strong className="text-purple-950">
                  {submitter?.name || teacher?.name || 'Dean & HoD'}
                </strong>
                ) holds Dean authority and cannot endorse their own teaching hours claim. The Academic Coordinator serves as the sole academic reviewer.
              </p>
            </div>
          )}

          {/* Prominent Special Exception Warning Block */}
          {(claim.is_special_condition || exceedsCap) && (
            <div className="p-4 rounded-2xl bg-amber-50/90 border-2 border-amber-300 text-xs space-y-2 shadow-2xs">
              <div className="flex items-center gap-2 text-amber-950 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-xs uppercase tracking-wide">
                  ⚠️ Special Exception &bull; Weekly Cap Override
                </span>
              </div>
              <p className="text-amber-900 leading-relaxed font-medium">
                {exceedsCap ? (
                  <>
                    This claim pushes the faculty member to{' '}
                    <strong className="font-mono text-amber-950 font-bold">{newWeeklyTotal.toFixed(1)} hrs</strong>,
                    exceeding their standard weekly instructional cap of{' '}
                    <strong className="font-mono text-amber-950 font-bold">{effectiveWeeklyCap.toFixed(1)} hrs/wk</strong> by{' '}
                    <strong className="font-mono text-amber-950 font-bold">
                      {overageHours.toFixed(1)} {overageHours === 1 ? 'hr' : 'hrs'}
                    </strong>.
                  </>
                ) : (
                  <>
                    This claim requests{' '}
                    <strong className="font-mono text-amber-950 font-bold">{thisRequestHours.toFixed(1)} hrs</strong>{' '}
                    (weekly total:{' '}
                    <strong className="font-mono text-amber-950 font-bold">{newWeeklyTotal.toFixed(1)} hrs</strong> /{' '}
                    <strong className="font-mono text-amber-950 font-bold">{effectiveWeeklyCap.toFixed(1)} hrs/wk</strong> cap)
                    and requires special institutional review.
                  </>
                )}
              </p>
              {claim.special_condition_reason ? (
                <div className="pt-2 border-t border-amber-200/80">
                  <span className="text-[10px] uppercase font-bold text-amber-800 tracking-wider block mb-1">
                    HoD Justification Reason:
                  </span>
                  <div className="p-2.5 rounded-xl bg-white/80 border border-amber-200 text-amber-950 font-medium italic">
                    &ldquo;{claim.special_condition_reason}&rdquo;
                  </div>
                </div>
              ) : (
                <div className="pt-1.5 text-[11px] text-amber-700 italic">
                  {exceedsCap
                    ? "Dynamically flagged: Cumulative approved and pending hours for this week exceed the faculty member's instructional cap."
                    : "Submitted under an administrative over-cap condition."}
                </div>
              )}
            </div>
          )}

          {/* Faculty Beneficiary & HoD Submitter Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Faculty Beneficiary */}
            <div className="p-3.5 rounded-2xl bg-slate-50/60 border border-slate-200/80 space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <GraduationCap className="w-3.5 h-3.5 text-slate-500" />
                <span>Faculty Beneficiary</span>
              </span>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-blue-100 text-blue-800 flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
                  {initials}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {teacher?.name || 'Faculty Member'}
                  </div>
                  <div className="text-[11px] font-medium text-slate-600 truncate">
                    {teacher?.academic_title || teacher?.role || 'Lecturer'}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {teacher?.email || 'N/A'}
                  </div>
                </div>
              </div>
            </div>

            {/* HoD Submitter */}
            <div className="p-3.5 rounded-2xl bg-slate-50/60 border border-slate-200/80 space-y-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Send className="w-3.5 h-3.5 text-[#540225]" />
                <span>Submitted By (HoD)</span>
              </span>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-pink-100 text-[#540225] flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {submitter?.name || 'Head of Department'}
                  </div>
                  <div className="text-[11px] font-medium text-slate-600 truncate">
                    {submitter?.academic_title || 'Head of Department'}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {submitter?.email || 'hod@tiu.edu.iq'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Course, Stage & Academic Details */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                <span>Course &amp; Academic Details</span>
              </span>
              <span className="px-2.5 py-0.5 rounded-md text-xs font-mono font-bold bg-slate-100 text-slate-800 border border-slate-200">
                {claim.course_code || 'GEN'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-0.5">
                <span className="text-slate-400 text-[10px] uppercase font-bold tracking-wider">
                  Course Title:
                </span>
                <p className="font-semibold text-slate-900">
                  {extractedCourseName || claim.course_code || 'Instructional Course'}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-slate-400 text-[10px] uppercase font-bold tracking-wider">
                  Academic Stage / Year:
                </span>
                <p className="font-semibold text-slate-900">
                  {extractedStage || 'Stage 1'}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-slate-400 text-[10px] uppercase font-bold tracking-wider">
                  Department:
                </span>
                <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{claim.department || teacher?.department?.name || 'Department'}</span>
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-slate-400 text-[10px] uppercase font-bold tracking-wider">
                  Date Completed:
                </span>
                <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    {new Date(claim.date).toLocaleDateString('en-US', {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </span>
                </p>
              </div>

              {/* Active Payroll Cycle */}
              {formattedCycleRange && (
                <div className="space-y-0.5 col-span-1 sm:col-span-2 p-2.5 rounded-xl bg-[#700c2f]/5 border border-[#700c2f]/15 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-[#700c2f] shrink-0" />
                    <div>
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                        Active Payroll Cycle Window:
                      </span>
                      <span className="font-bold text-[#700c2f] text-xs">
                        {formattedCycleRange}
                      </span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#700c2f]/10 text-[#700c2f] border border-[#700c2f]/20 uppercase tracking-wider shrink-0">
                    Active Cycle
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Weekly Hours Tracker Section */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 flex-wrap gap-2">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-slate-400" />
                <span>Weekly Hours Tracker</span>
              </span>
              <span className="text-[10px] font-mono font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                {weekBounds.label} (Sun – Sat)
              </span>
            </div>

            {/* 4-Item Math Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              {/* 1. Weekly Cap */}
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
                  Weekly Cap
                </span>
                <span className="font-bold text-slate-800 text-sm font-mono">
                  {effectiveWeeklyCap.toFixed(1)} hrs
                </span>
                <span className="text-[9px] text-slate-400 block mt-0.5">Authorized Limit</span>
              </div>

              {/* 2. Prior Hours This Week */}
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
                  Prior Hours
                </span>
                <span className="font-bold text-slate-700 text-sm font-mono">
                  {isLoadingWeekHours && fetchedPriorHours === null && immediatePriorHours === null
                    ? '...'
                    : `${priorWeekHours.toFixed(1)} hrs`}
                </span>
                <span className="text-[9px] text-slate-400 block mt-0.5">Logged This Week</span>
              </div>

              {/* 3. This Request */}
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">
                  This Request
                </span>
                <span className="font-extrabold text-amber-950 text-sm font-mono">
                  +{thisRequestHours.toFixed(1)} hrs
                </span>
                <span className="text-[9px] text-amber-700 font-medium block mt-0.5">Current Claim</span>
              </div>

              {/* 4. New Weekly Total */}
              <div
                className={`p-2.5 rounded-xl border ${exceedsCap
                  ? 'bg-rose-50/80 border-rose-300'
                  : 'bg-emerald-50/80 border-emerald-200'
                  }`}
              >
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider block ${exceedsCap ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                >
                  New Total
                </span>
                <span
                  className={`font-extrabold text-sm font-mono ${exceedsCap ? 'text-rose-950' : 'text-emerald-950'
                    }`}
                >
                  {newWeeklyTotal.toFixed(1)} hrs
                </span>
                <span
                  className={`text-[9px] font-bold block mt-0.5 ${exceedsCap ? 'text-rose-600' : 'text-emerald-600'
                    }`}
                >
                  {exceedsCap ? '⚠️ Over Cap' : '✓ Within Cap'}
                </span>
              </div>
            </div>

            {/* Progress Bar & Status Line */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 font-medium">
                  Weekly Utilization:{' '}
                  <strong className="font-mono text-slate-800">
                    {((newWeeklyTotal / (effectiveWeeklyCap || 8)) * 100).toFixed(0)}%
                  </strong>
                </span>
                {exceedsCap ? (
                  <span className="text-rose-700 font-bold flex items-center gap-1 font-mono text-[11px]">
                    <AlertTriangle className="w-3 h-3 text-rose-500 shrink-0" />
                    Exceeds cap by {overageHours.toFixed(1)} {overageHours === 1 ? 'hr' : 'hrs'}
                  </span>
                ) : (
                  <span className="text-emerald-700 font-medium font-mono text-[11px]">
                    {(effectiveWeeklyCap - newWeeklyTotal).toFixed(1)} hrs remaining under cap
                  </span>
                )}
              </div>

              {/* Progress Bar with Cap Marker */}
              <div className="relative w-full h-2.5 bg-slate-100 rounded-full border border-slate-200/80">
                <div className="w-full h-full rounded-full overflow-hidden flex">
                  {/* Prior logged hours segment */}
                  <div
                    className="h-full bg-slate-500 transition-all duration-300"
                    style={{ width: `${currentPercent}%` }}
                    title={`Prior logged: ${priorWeekHours.toFixed(1)} hrs`}
                  />
                  {/* This claim segment */}
                  <div
                    className={`h-full transition-all duration-300 ${exceedsCap ? 'bg-rose-500' : 'bg-amber-500'
                      }`}
                    style={{ width: `${newPercent}%` }}
                    title={`This claim: +${thisRequestHours.toFixed(1)} hrs`}
                  />
                </div>

                {/* Vertical Cap Marker */}
                {capPercent <= 100 && (
                  <div
                    className="absolute -top-1 -bottom-1 w-[2.5px] bg-slate-900 rounded-full z-10 pointer-events-none shadow-2xs"
                    style={{ left: `${capPercent}%` }}
                    title={`Weekly Cap: ${effectiveWeeklyCap.toFixed(1)} hrs/wk`}
                  />
                )}
              </div>

              {/* Legend */}
              <div className="flex items-center justify-between text-[10px] text-slate-500 font-medium pt-0.5 flex-wrap gap-1">
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-slate-500 inline-block" />
                    <span>Prior Hours ({priorWeekHours.toFixed(1)}h)</span>
                  </span>
                  <span className="flex items-center gap-1">
                    <span
                      className={`w-2 h-2 rounded-full inline-block ${exceedsCap ? 'bg-rose-500' : 'bg-amber-500'
                        }`}
                    />
                    <span>This Claim (+{thisRequestHours.toFixed(1)}h)</span>
                  </span>
                </div>
                <span className="font-mono text-slate-700 font-bold">
                  Cap: {effectiveWeeklyCap.toFixed(1)} hrs/wk
                </span>
              </div>
            </div>
          </div>

          {/* Hours Breakdown: Theoretical vs. Practical */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>Hours Breakdown &amp; Session Format</span>
            </span>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
                  Theoretical
                </span>
                <span className="font-bold text-slate-800 text-sm font-mono">
                  {parsedTheo != null ? `${parsedTheo.toFixed(1)}h` : '—'}
                </span>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
                  Practical / Lab
                </span>
                <span className="font-bold text-slate-800 text-sm font-mono">
                  {parsedPrac != null ? `${parsedPrac.toFixed(1)}h` : '—'}
                </span>
              </div>

              <div className="p-2.5 rounded-xl bg-pink-50/70 border border-pink-200">
                <span className="text-[10px] font-bold text-[#540225] uppercase tracking-wider block">
                  Total Hours
                </span>
                <span className="font-extrabold text-[#540225] text-sm font-mono">
                  {Number(claim.hours).toFixed(1)}h
                </span>
              </div>
            </div>

            {claim.session_type && (
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-1">
                <span className="font-medium text-slate-600">Full Session String:</span>
                <span className="font-mono text-slate-700">{claim.session_type}</span>
              </div>
            )}
          </div>

          {/* HoD Session Activity Notes */}
          <div className="space-y-1.5">
            <span className="text-[11px] uppercase tracking-wider text-slate-500 font-bold flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              <span>Head of Department Activity Notes</span>
            </span>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 leading-relaxed min-h-[50px] flex items-center">
              {displayNotes ? (
                <p className="font-medium text-slate-800 whitespace-pre-wrap">{displayNotes}</p>
              ) : (
                <p className="text-slate-400 italic">No notes provided.</p>
              )}
            </div>
          </div>

          {/* Dean Endorsement Stamp (Stage 1) if completed */}
          {(claim.dean_approved_at || claim.dean_approved_by) && claim.status !== 'REJECTED' && (
            <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 flex items-center justify-between text-xs text-blue-900">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <span className="font-bold block">
                    {isAutoEndorsedDean
                      ? 'Auto-endorsed (Submitter is Faculty Dean)'
                      : claim.dean_endorsement_note || 'Stage 1 Endorsed by Faculty Dean'}
                  </span>
                  {claim.dean_approver?.name && (
                    <span className="text-[11px] text-blue-700">
                      Dean: {claim.dean_approver.name}
                      {isAutoEndorsedDean ? ' • Dual Dean & HoD' : ''}
                    </span>
                  )}
                </div>
              </div>
              <span className="text-[11px] text-blue-700 font-mono">
                {claim.dean_approved_at
                  ? new Date(claim.dean_approved_at).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })
                  : 'Endorsed'}
              </span>
            </div>
          )}

          {/* Rejection Feedback if claim is currently rejected */}
          {claim.status === 'REJECTED' && claim.rejection_reason && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-1 text-xs">
              <span className="text-[10px] uppercase font-bold tracking-wider text-rose-700 flex items-center gap-1.5">
                <XCircle className="w-3.5 h-3.5 text-rose-600" />
                <span>
                  Rejection Reason ({claim.rejected_by_role === 'DEAN' ? 'Faculty Dean' : 'Academic Coordinator'})
                </span>
              </span>
              <p className="text-rose-950 font-medium leading-relaxed">{claim.rejection_reason}</p>
            </div>
          )}

          {/* Submission Timestamp & Metadata */}
          <div className="text-[11px] text-slate-400 flex items-center justify-between px-1 pt-1 border-t border-slate-100">
            <span>
              Submitted on:{' '}
              {claim.created_at
                ? new Date(claim.created_at).toLocaleString('en-US', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })
                : new Date(claim.date).toLocaleDateString('en-US')}
            </span>
            <span className="font-mono text-[10px] text-slate-400">ID: {claim.id.slice(0, 8)}...</span>
          </div>
        </div>

        {/* 3. Modal Actions Footer */}
        <div className="shrink-0 px-6 py-3.5 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold transition-all cursor-pointer"
          >
            Close
          </button>

          <div className="flex items-center gap-2">
            {/* Direct actions if in Dean mode & pending dean */}
            {mode === 'dean' && isPendingDean && (
              <>
                {onReject && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onReject(claim);
                    }}
                    disabled={isActingLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold border border-rose-200 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5 text-rose-600" />
                    <span>Reject Claim</span>
                  </button>
                )}

                {onEndorse && (
                  <button
                    type="button"
                    onClick={() => {
                      onEndorse(claim.id);
                      onClose();
                    }}
                    disabled={isActingLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isActingLoading ? 'Endorsing...' : 'Endorse to Coordinator'}</span>
                  </button>
                )}
              </>
            )}

            {/* Direct actions if in Coordinator mode & pending coordinator */}
            {mode === 'coordinator' && isPendingCoordinator && (
              <>
                {onReject && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onReject(claim);
                    }}
                    disabled={isActingLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold border border-rose-200 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5 text-rose-600" />
                    <span>Reject</span>
                  </button>
                )}

                {onApprove && (
                  <button
                    type="button"
                    onClick={() => {
                      onApprove(claim.id);
                      onClose();
                    }}
                    disabled={isActingLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Accept &amp; Approve</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

