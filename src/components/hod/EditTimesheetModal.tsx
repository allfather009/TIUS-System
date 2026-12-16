'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { X, Calendar, Clock, BookOpen, Check, AlertTriangle, Lock, Info } from 'lucide-react';
import { Timesheet } from '@/types/database';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';
import { DatePicker } from '@/components/ui/DatePicker';
import {
  getPreviousAndActiveSubmissionBounds,
  isUniversityWeekend,
} from '@/lib/utils';
import { getPayrollSettings } from '@/lib/services/payrollSettingsService';

const sessionTypeOptions: CustomSelectOption[] = [
  { value: 'Instructional Lab Session', label: 'Instructional Lab Session' },
  { value: 'Makeup Lecture', label: 'Makeup Lecture' },
  { value: 'Exam Supervision', label: 'Exam Supervision' },
  { value: 'Senior Capstone Review', label: 'Senior Capstone Review' },
];

interface EditTimesheetModalProps {
  timesheet: Timesheet | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (id: string, updates: Partial<Timesheet>) => Promise<void>;
}

export function EditTimesheetModal({
  timesheet,
  isOpen,
  onClose,
  onSave,
}: EditTimesheetModalProps) {
  const [date, setDate] = useState('');
  const [hours, setHours] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [sessionType, setSessionType] = useState('');
  const [notes, setNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isCycleLocked, setIsCycleLocked] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [prevTimesheetId, setPrevTimesheetId] = useState<string | null>(null);
  if (timesheet && timesheet.id !== prevTimesheetId) {
    setPrevTimesheetId(timesheet.id);
    setDate(timesheet.date || '');
    setHours(String(timesheet.hours || ''));
    setCourseCode(timesheet.course_code || '');
    setSessionType(timesheet.session_type || 'Instructional Lab Session');
    setNotes(timesheet.notes || '');
    setErrorMsg(null);
  }

  const submissionBounds = useMemo(() => {
    return getPreviousAndActiveSubmissionBounds();
  }, [isOpen, date]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    let cancelled = false;
    getPayrollSettings()
      .then((s) => {
        if (!cancelled) {
          setIsCycleLocked(Boolean(s?.is_locked));
        }
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const isDateOutOfWindow = useMemo(() => {
    if (!date) return true;
    return date < submissionBounds.minDate || date > submissionBounds.maxDate;
  }, [date, submissionBounds]);

  const isPriorCycleDate = useMemo(() => {
    return Boolean(
      date &&
        date >= submissionBounds.minDate &&
        date < submissionBounds.activeCycle.startDate
    );
  }, [date, submissionBounds]);

  const isWeekend = useMemo(() => (date ? isUniversityWeekend(date) : false), [date]);
  const isPaidClaim = String(timesheet?.status || '').toUpperCase() === 'PAID';

  if (!isOpen || !timesheet) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (isCycleLocked) {
      setErrorMsg('Submissions and edits for the current billing cycle are temporarily paused by Finance.');
      return;
    }

    if (isPaidClaim) {
      setErrorMsg('Finalized Paid claims are permanently sealed in the Payment Archive and cannot be edited.');
      return;
    }

    if (isDateOutOfWindow) {
      setErrorMsg(`Date Completed must be between ${submissionBounds.minDate} (previous cycle start) and ${submissionBounds.maxDate} (today).`);
      return;
    }

    if (isWeekend) {
      setErrorMsg('Friday and Saturday are official university weekend days. Extra hours can only be logged for active working days (Sunday – Thursday).');
      return;
    }

    const numHours = parseFloat(hours);
    if (isNaN(numHours) || numHours <= 0) {
      setErrorMsg('Hours must be greater than 0.');
      return;
    }

    setIsSaving(true);
    try {
      await onSave(timesheet.id, {
        date,
        hours: numHours,
        course_code: courseCode.trim().toUpperCase(),
        session_type: sessionType,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      console.error(err);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update timesheet.');
    } finally {
      setIsSaving(false);
    }
  };

  const isBlocked =
    isSaving ||
    isCycleLocked ||
    isPaidClaim ||
    isDateOutOfWindow ||
    isWeekend;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-lg max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h2 className="font-headline text-base sm:text-lg font-bold text-[#0b1c30] leading-tight">
              Edit Timesheet Record
            </h2>
            <p className="text-[11px] text-slate-500 leading-tight">
              Editing log for <strong className="text-slate-800">{timesheet.teacher?.name || 'Faculty Member'}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Container with Scrollable Body & Pinned Footer */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* 2. Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5">
            {isCycleLocked && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800">
                <Lock className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-rose-900">Submissions Locked</p>
                  <p className="mt-0.5 text-rose-700 leading-relaxed">
                    Submissions and edits for the current billing cycle are temporarily paused by Finance.
                  </p>
                </div>
              </div>
            )}

            {isPriorCycleDate && !isCycleLocked && (
              <div className="p-3 rounded-xl bg-blue-50/90 border border-blue-200 flex items-start gap-2.5 text-xs text-blue-900">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  Prior-cycle class date: weekly cap is checked against that class&apos;s week, and payout will be included in the current active cycle ({submissionBounds.activeCycle.rangeLabel}) upon approval.
                </p>
              </div>
            )}

            {isDateOutOfWindow && !isCycleLocked && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Outside Allowed Submission Window</p>
                  <p className="mt-0.5 leading-relaxed">
                    Extra hours can only be submitted or edited for dates between {submissionBounds.minDate} (start of previous cycle) and {submissionBounds.maxDate} (today).
                  </p>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center gap-2 text-xs text-red-800">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  Date
                </label>
                <DatePicker
                  value={date}
                  onChange={setDate}
                  minDate={submissionBounds.minDate}
                  maxDate={submissionBounds.maxDate}
                  disabled={isCycleLocked}
                  isWeekend={isWeekend}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  Duration (Hours)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="12"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  disabled={isCycleLocked}
                  required
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 font-mono disabled:opacity-60"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5 text-slate-500" />
                  Course Code
                </label>
                <input
                  type="text"
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value)}
                  disabled={isCycleLocked}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 uppercase disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">Session Type</label>
                <CustomSelect
                  value={sessionType}
                  onChange={setSessionType}
                  options={sessionTypeOptions}
                  disabled={isCycleLocked}
                  placeholder="Select Session Type..."
                  searchable={false}
                  triggerClassName="h-10"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Activity Description</label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={isCycleLocked}
                required
                className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 resize-none disabled:opacity-60"
              />
            </div>
          </div>

          {/* 3. Pinned Bottom Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBlocked}
              className="px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm hover:shadow flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Check className="w-4 h-4" />
              <span>{isSaving ? 'Saving...' : 'Update Log'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
