'use client';

import React from 'react';
import { Calendar, GraduationCap, Clock, Download } from 'lucide-react';

interface TeacherHeroProps {
  teacherName?: string;
  departmentFaculty?: string;
  semester?: string;
  selectedMonth?: string;
  weeklyCap?: number;
  onDownloadSlip?: () => void;
}

export function TeacherHero({
  teacherName = 'Faculty Member',
  departmentFaculty = 'Department of Academic Studies',
  semester = 'Academic Year 2026–2027',
  selectedMonth = 'Active Cycle',
  weeklyCap = 8.0,
  onDownloadSlip,
}: TeacherHeroProps) {
  return (
    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pt-2">
      {/* Left: Greeting & Faculty Affiliation */}
      <div className="space-y-1.5">
        <h1 className="font-headline text-2xl sm:text-3xl lg:text-[32px] font-bold text-[#0b1c30] tracking-tight">
          Welcome back, {teacherName}
        </h1>
        <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-500 font-medium">
          <GraduationCap className="w-4 h-4 text-[#721c3b]" />
          <span className="font-semibold text-[#540225]">{departmentFaculty}</span>
          <span>•</span>
          <span>{semester}</span>
        </div>
      </div>

      {/* Right: Weekly Cap, Active Cycle & Download Monthly Slip */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-semibold shadow-2xs">
          <Clock className="w-4 h-4 text-amber-700" />
          <span>Weekly Hours Cap: <strong className="font-mono text-amber-950 font-bold">{weeklyCap.toFixed(1)}h/wk</strong></span>
        </div>
        <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold shadow-2xs">
          <Calendar className="w-4 h-4 text-slate-500" />
          <span>{selectedMonth}</span>
        </div>
        {onDownloadSlip && (
          <button
            type="button"
            onClick={onDownloadSlip}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold shadow-xs hover:shadow transition-all cursor-pointer active:scale-95"
          >
            <Download className="w-4 h-4" />
            <span>Download Monthly Slip</span>
          </button>
        )}
      </div>
    </div>
  );
}
