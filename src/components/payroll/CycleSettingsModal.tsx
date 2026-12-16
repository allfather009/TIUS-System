'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Calendar,
  CalendarCheck2,
  Lock,
  Unlock,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { PayrollSettings } from '@/types/database';
import {
  computeAutoCycleDates,
  formatCycleDates,
  getDayOrdinal,
} from '@/lib/services/payrollSettingsService';
import { getTIUPayrollCyclePresets, TIUPayrollPresetBox } from '@/lib/utils';
import { CustomSelectOption } from '@/components/ui/CustomSelect';

interface CycleSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: PayrollSettings;
  onSave: (updated: Partial<PayrollSettings>) => Promise<void>;
  onRequestCloseCycle?: () => void;
}

export function CycleSettingsModal({
  isOpen,
  onClose,
  settings,
  onSave,
  onRequestCloseCycle,
}: CycleSettingsModalProps) {
  const [autoLock, setAutoLock] = useState(settings?.auto_lock ?? true);
  const [autoCycleDay, setAutoCycleDay] = useState<number>(settings?.auto_cycle_day ?? 25);
  const [startDate, setStartDate] = useState(settings?.start_date || '');
  const [endDate, setEndDate] = useState(settings?.end_date || '');
  const [isLocked, setIsLocked] = useState(settings?.is_locked ?? false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cycleDayOptions: CustomSelectOption[] = useMemo(() => {
    return Array.from({ length: 31 }, (_, i) => i + 1).map((day) => ({
      value: String(day),
      label: `${day} (${getDayOrdinal(day)})`,
    }));
  }, []);

  // 100% Dynamic 3 TIU Payroll Cycle Presets [Previous Cycle, Current Cycle, Next Cycle]
  const cyclePresets: TIUPayrollPresetBox[] = useMemo(() => {
    return getTIUPayrollCyclePresets(new Date());
  }, []);

  // Sync state whenever modal opens or settings change
  useEffect(() => {
    if (isOpen && settings) {
      const isAuto = settings.auto_lock ?? true;
      const day = settings.auto_cycle_day ?? 26;
      setAutoLock(isAuto);
      setAutoCycleDay(day);
      if (isAuto) {
        const auto = computeAutoCycleDates(day, new Date());
        setStartDate(auto.startDate);
        setEndDate(auto.endDate);
      } else {
        setStartDate(settings.start_date || '');
        setEndDate(settings.end_date || '');
      }
      setIsLocked(settings.is_locked ?? false);

      setErrorMsg(null);
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleToggleAuto = () => {
    const nextAuto = !autoLock;
    setAutoLock(nextAuto);
    if (nextAuto) {
      const auto = computeAutoCycleDates(undefined, new Date());
      setStartDate(auto.startDate);
      setEndDate(auto.endDate);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!startDate || !endDate) {
      setErrorMsg('Both start and end dates are required for the payroll cycle.');
      return;
    }

    if (startDate > endDate) {
      setErrorMsg('Start date cannot be after the end date.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        auto_lock: autoLock,
        auto_cycle_day: autoCycleDay,
        start_date: startDate,
        end_date: endDate,
        is_locked: isLocked,
        cycle_name: formatCycleDates(startDate, endDate),
      });
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update payroll cycle settings');
    } finally {
      setSaving(false);
    }
  };

  const cyclePreview = formatCycleDates(startDate, endDate);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-xl max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-[#eff4ff] via-slate-50 to-[#fff8f6]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#540225] text-white flex items-center justify-center shadow-xs shrink-0">
              <Calendar className="w-4 h-4 text-amber-300" />
            </div>
            <div>
              <h2 className="font-headline font-bold text-base text-[#0b1c30] leading-tight">
                Cycle Settings &amp; Lockout
              </h2>
              <p className="text-[11px] text-slate-500 font-medium leading-tight">
                Configure dynamic billing windows and global submission freeze
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/50 rounded-lg transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Container with Scrollable Body & Pinned Footer */}
        <form onSubmit={handleSave} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* 2. Scrollable Compact Body */}
          <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3">
            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center gap-2 text-xs text-red-800">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Active Cycle Preview Banner */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
              <div className="space-y-0.5">
                <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                  Target Payroll Window
                </span>
                <p className="font-headline font-bold text-sm text-[#0b1c30]">
                  {cyclePreview}
                </p>
              </div>
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${
                  isLocked
                    ? 'bg-red-50 text-red-800 border-red-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {isLocked ? (
                  <>
                    <Lock className="w-3.5 h-3.5 text-red-600" />
                    <span>Cycle Locked</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Cycle Open</span>
                  </>
                )}
              </div>
            </div>

            {/* Control 1: Auto-Lock Toggle with Clean Integrated Status Pill */}
            <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                  <label className="font-bold text-xs text-slate-900 cursor-pointer truncate" onClick={handleToggleAuto}>
                    Enable Automatic Rolling Cycle
                  </label>
                  {autoLock && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      <span>Active TIU Sync</span>
                    </span>
                  )}
                </div>

                {/* Toggle switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoLock}
                  onClick={handleToggleAuto}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 ${
                    autoLock ? 'bg-[#540225]' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                      autoLock ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <p className="text-[11px] text-slate-500 leading-normal">
                Automatically advances the active payroll cycle on the first Sunday after each month&apos;s last Thursday (TIU Official Calendar).
              </p>
            </div>

            {/* Quick TIU Institutional Cycle Presets (Read-Only when Automatic Rolling Cycle is ON) */}
            <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#540225]" />
                  TIU Official Payroll Cycle Presets
                </span>
                {autoLock ? (
                  <span className="text-[10px] text-slate-400 font-medium flex items-center gap-1">
                    <Lock className="w-3 h-3 text-slate-400" />
                    Locked by Auto Cycle
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-400 font-medium">
                    Sunday → Last Thursday
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {cyclePresets.map((preset) => {
                  const isSelected = startDate === preset.startDate && endDate === preset.endDate;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={autoLock}
                      aria-disabled={autoLock}
                      onClick={() => {
                        if (autoLock) return;
                        setStartDate(preset.startDate);
                        setEndDate(preset.endDate);
                      }}
                      title={
                        autoLock
                          ? 'Turn off Enable Automatic Rolling Cycle to manually select a different preset'
                          : `Select ${preset.name} (${preset.dateRange})`
                      }
                      className={`p-2.5 rounded-xl text-left border transition-all ${
                        autoLock
                          ? isSelected
                            ? 'bg-burgundy-50/70 border-[#540225]/60 text-[#540225] ring-1 ring-[#540225]/40 cursor-not-allowed opacity-90'
                            : 'bg-slate-100/80 border-slate-200 text-slate-400 cursor-not-allowed opacity-65'
                          : isSelected
                          ? 'bg-burgundy-50 border-[#540225] text-[#540225] shadow-xs ring-1 ring-[#540225] cursor-pointer'
                          : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1 shrink-0">
                          <span className={`whitespace-nowrap text-xs font-bold ${autoLock && !isSelected ? 'text-slate-500' : 'text-slate-900'}`}>{preset.name}</span>
                          {preset.isCurrent && (
                            <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-tight rounded bg-emerald-100 text-emerald-800 shrink-0">
                              Current
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-semibold px-1 py-0.5 rounded bg-white/90 border border-slate-200 text-slate-600 shrink-0">
                          {preset.weeksCount}w
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono mt-1">
                        <span className="truncate">{preset.dateRange}</span>
                        <span className="text-[10px] text-slate-400 capitalize font-sans shrink-0">{preset.badge}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Control 2: Date Overrides */}
            <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-800">
                  Cycle Date Overrides
                </label>
                {autoLock && (
                  <span className="text-[10px] text-slate-400 font-medium flex items-center gap-1">
                    <Lock className="w-3 h-3 text-slate-400" />
                    Locked by Auto Cycle
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Start Date */}
                <div className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">
                    Cycle Start Date
                  </span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    disabled={autoLock}
                    className={`w-full h-9 px-3 rounded-lg border text-xs font-semibold transition-all ${
                      autoLock
                        ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed opacity-80'
                        : 'bg-white text-slate-900 border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:border-[#721c3b]'
                    }`}
                  />
                </div>

                {/* End Date */}
                <div className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">
                    Cycle End Date
                  </span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    disabled={autoLock}
                    className={`w-full h-9 px-3 rounded-lg border text-xs font-semibold transition-all ${
                      autoLock
                        ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed opacity-80'
                        : 'bg-white text-slate-900 border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:border-[#721c3b]'
                    }`}
                  />
                </div>
              </div>
            </div>

            {/* Control 3: System Lock Toggle */}
            <div
              className={`p-3 rounded-xl border transition-all ${
                isLocked
                  ? 'bg-red-50/70 border-red-200 shadow-xs'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {isLocked ? (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                  ) : (
                    <Lock className="w-4 h-4 text-slate-600 shrink-0" />
                  )}
                  <label
                    className={`font-bold text-xs cursor-pointer ${
                      isLocked ? 'text-red-900' : 'text-slate-900'
                    }`}
                    onClick={() => setIsLocked(!isLocked)}
                  >
                    Lock System for Current Cycle
                  </label>
                </div>

                {/* Master Lock switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={isLocked}
                  onClick={() => setIsLocked(!isLocked)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-red-500/30 ${
                    isLocked ? 'bg-red-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                      isLocked ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <p className={`text-[11px] leading-relaxed mt-1 ${isLocked ? 'text-red-700' : 'text-slate-500'}`}>
                When active, faculty cannot submit or edit hours falling between{' '}
                <span className="font-semibold">{startDate || 'start'}</span> and{' '}
                <span className="font-semibold">{endDate || 'end'}</span>.
              </p>
            </div>
          </div>

          {/* 3. Pinned Bottom Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-between gap-2.5 flex-wrap">
            {onRequestCloseCycle ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestCloseCycle();
                }}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-bold transition-colors cursor-pointer"
              >
                <CalendarCheck2 className="w-3.5 h-3.5 text-amber-700" />
                <span>Close Billing Cycle...</span>
              </button>
            ) : (
              <div />
            )}
            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-white transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-sm hover:shadow disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving to Supabase...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-amber-300" />
                    <span>Save Cycle Settings</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
