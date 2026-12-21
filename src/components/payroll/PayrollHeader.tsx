'use client';

import React, { useMemo } from 'react';
import { CalendarCog, CalendarCheck2, Lock } from 'lucide-react';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';

interface PayrollCycleOption {
  label: string;
  value: string;
  count?: number;
}

interface PayrollHeaderProps {
  title?: string;
  subtitle?: string;
  selectedCycle?: string;
  onCycleChange?: (cycle: string) => void;
  availableCycles?: PayrollCycleOption[];
  isLocked?: boolean;
  onOpenCycleSettings?: () => void;
  onCloseCycle?: () => void;
}

export function PayrollHeader({
  title = 'Payroll & Finance Disbursal',
  subtitle = 'Monthly Extra Hours Remuneration Summary',
  selectedCycle = '',
  onCycleChange,
  availableCycles = [],
  isLocked = false,
  onOpenCycleSettings,
  onCloseCycle,
}: PayrollHeaderProps) {
  const selectOptions: CustomSelectOption[] = useMemo(
    () =>
      availableCycles.map((c) => ({
        value: c.value,
        label: c.label,
        badge: c.count != null && c.count > 0 ? `${c.count}` : undefined,
      })),
    [availableCycles]
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Top Section: Title & Subtitle on left, Single Cycle Selector Dropdown on right */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
            {title}
          </h1>

          <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
            <span className="font-medium text-slate-700">{subtitle}</span>
          </div>
        </div>

        {/* Top Right: Formal Cycle Selector Dropdown (+ optional Lock / Settings / Close controls) */}
        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto shrink-0">
          {isLocked && (
            <span className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-rose-50 text-rose-800 border border-rose-200 text-xs font-semibold">
              <Lock className="w-3.5 h-3.5 text-rose-600" />
              <span>Locked</span>
            </span>
          )}

          {onCycleChange && selectOptions.length > 0 && (
            <div className="w-full sm:w-64 shrink-0">
              <label className="sr-only">Billing Cycle</label>
              <CustomSelect
                value={selectedCycle}
                onChange={onCycleChange}
                options={selectOptions}
                placeholder="Select Billing Cycle..."
                searchable={false}
                triggerClassName="h-10 bg-white border-slate-200 shadow-2xs font-semibold text-xs text-slate-800"
              />
            </div>
          )}

          {onOpenCycleSettings && (
            <button
              type="button"
              onClick={onOpenCycleSettings}
              title="Configure billing cycle settings and submission lock"
              aria-label="Cycle Settings"
              className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-white hover:bg-slate-50 text-slate-600 hover:text-[#540225] border border-slate-200 hover:border-slate-300 shadow-2xs transition-all cursor-pointer shrink-0"
            >
              <CalendarCog className="w-4 h-4" />
            </button>
          )}

          {onCloseCycle && (
            <button
              type="button"
              onClick={onCloseCycle}
              title="Close active billing cycle and advance to next cycle"
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold border border-[#540225] shadow-xs transition-all cursor-pointer hover:shadow-sm active:scale-[0.99]"
            >
              <CalendarCheck2 className="w-3.5 h-3.5 text-amber-300" />
              <span>Close Billing Cycle</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
