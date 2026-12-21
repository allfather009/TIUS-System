'use client';

import React from 'react';
import { GraduationCap, Clock, Download } from 'lucide-react';
import { CustomSelect, CustomSelectOption } from '@/components/ui/CustomSelect';

interface TeacherHeroProps {
  teacherName?: string;
  departmentFaculty?: string;
  semester?: string;
  selectedCycleId?: string;
  cycleOptions?: CustomSelectOption[];
  onSelectCycle?: (cycleId: string) => void;
  weeklyCap?: number;
  approvedHoursInCycle?: number;
  onDownloadSlip?: () => void;
}

export function TeacherHero({
  teacherName = 'Faculty Member',
  departmentFaculty = 'Department of Academic Studies',
  semester = 'Academic Year 2026–2027',
  selectedCycleId = '',
  cycleOptions = [],
  onSelectCycle,
  weeklyCap = 8.0,
  approvedHoursInCycle = 0,
  onDownloadSlip,
}: TeacherHeroProps) {
  const canDownloadSlip = approvedHoursInCycle > 0;

  return (
    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pt-1">
      {/* Left: Formal Portal Title & Faculty Identity Line */}
      <div className="space-y-1">
        <h1 className="font-headline text-2xl sm:text-3xl font-bold text-[#0b1c30] tracking-tight">
          Teaching Portal
        </h1>
        <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs sm:text-sm text-slate-500 font-medium">
          <GraduationCap className="w-4 h-4 text-[#721c3b] shrink-0" />
          <span className="font-semibold text-slate-800">{teacherName}</span>
          <span className="text-slate-300">•</span>
          <span className="font-semibold text-[#540225]">{departmentFaculty}</span>
          <span className="text-slate-300">•</span>
          <span>{semester}</span>
        </div>
      </div>

      {/* Right: Neutral Weekly Cap, Interactive Cycle Selector & Guarded Monthly Slip Download */}
      <div className="flex items-center gap-2.5 flex-wrap">
        <div className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium">
          <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>
            Weekly Hours Cap:{' '}
            <strong className="font-mono text-slate-800 font-bold">
              {weeklyCap.toFixed(1)}h/wk
            </strong>
          </span>
        </div>

        {cycleOptions.length > 0 && onSelectCycle && (
          <div className="w-full sm:w-64 shrink-0">
            <label className="sr-only">Billing Cycle</label>
            <CustomSelect
              value={selectedCycleId}
              onChange={onSelectCycle}
              options={cycleOptions}
              placeholder="Select Billing Cycle..."
              searchable={false}
              triggerClassName="h-10 bg-white border-slate-200 shadow-2xs font-semibold text-xs text-slate-800"
            />
          </div>
        )}

        {onDownloadSlip && (
          <button
            type="button"
            onClick={canDownloadSlip ? onDownloadSlip : undefined}
            disabled={!canDownloadSlip}
            title={
              canDownloadSlip
                ? 'Download monthly extra hours remuneration slip for the selected cycle'
                : 'No approved hours in this cycle'
            }
            className={`inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-bold transition-all shrink-0 ${
              canDownloadSlip
                ? 'bg-[#540225] hover:bg-[#721c3b] text-white shadow-xs hover:shadow cursor-pointer active:scale-95'
                : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
            }`}
          >
            <Download className="w-4 h-4" />
            <span>Download Monthly Slip</span>
          </button>
        )}
      </div>
    </div>
  );
}
