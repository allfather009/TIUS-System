'use client';

import React from 'react';
import { FolderKanban, List, Search } from 'lucide-react';

interface PayrollViewControlsProps {
  viewMode: 'by-department' | 'flat-list';
  onViewModeChange: (mode: 'by-department' | 'flat-list') => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
}

export function PayrollViewControls({
  viewMode,
  onViewModeChange,
  searchQuery,
  onSearchQueryChange,
}: PayrollViewControlsProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      {/* Left Controls: Search bar */}
      <div className="flex items-center gap-2 w-full sm:w-auto">
        <div className="relative flex-1 sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Filter faculty name, rank..."
            className="w-full h-10 pl-9 pr-4 rounded-xl bg-slate-100 border border-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white focus:border-slate-200 transition-all"
          />
        </div>
      </div>

      {/* Right Controls: View Switcher (Cycle selector consolidated into page header) */}
      <div className="flex items-center gap-3 flex-wrap sm:justify-end">
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200/80 text-xs font-semibold">
          <button
            type="button"
            onClick={() => onViewModeChange('by-department')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
              viewMode === 'by-department'
                ? 'bg-white text-[#0b1c30] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderKanban className="w-3.5 h-3.5 text-[#540225]" />
            <span>By Department</span>
          </button>

          <button
            type="button"
            onClick={() => onViewModeChange('flat-list')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
              viewMode === 'flat-list'
                ? 'bg-white text-[#0b1c30] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5 text-slate-500" />
            <span>Flat Staff List</span>
          </button>
        </div>
      </div>
    </div>
  );
}
