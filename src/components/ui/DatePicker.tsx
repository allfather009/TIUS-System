'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, AlertCircle } from 'lucide-react';
import { isUniversityWeekend } from '@/lib/utils';

export interface DatePickerProps {
  value: string; // 'YYYY-MM-DD'
  onChange: (date: string) => void;
  minDate?: Date | string;
  maxDate?: Date | string;
  disabled?: boolean | ((date: Date) => boolean);
  isWeekend?: boolean;
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
  align?: 'left' | 'right';
  id?: string;
}

/**
 * Timezone-safe date string parser (splits YYYY-MM-DD)
 */
function parseLocalDate(dateStr: string): Date {
  if (!dateStr || !dateStr.includes('-')) return new Date();
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * Timezone-safe date formatter (returns YYYY-MM-DD)
 */
function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const DAY_NAMES_SHORT = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export function DatePicker({
  value,
  onChange,
  minDate,
  maxDate = new Date(), // default restricts future dates
  disabled = false,
  isWeekend: propIsWeekend,
  placeholder = 'Select date...',
  className = '',
  triggerClassName = '',
  align = 'left',
  id,
}: DatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Parse current active value
  const selectedDate = useMemo(() => {
    return value ? parseLocalDate(value) : null;
  }, [value]);

  // View state for month & year navigation
  const [viewYear, setViewYear] = useState<number>(() => {
    const d = value ? parseLocalDate(value) : new Date();
    return d.getFullYear();
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const d = value ? parseLocalDate(value) : new Date();
    return d.getMonth();
  });

  // Keep view aligned with value when value changes externally
  useEffect(() => {
    if (value) {
      const d = parseLocalDate(value);
      setViewYear(d.getFullYear());
      setViewMonth(d.getMonth());
    }
  }, [value]);

  // Click outside listener
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Handle keyboard escape
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // Check if a given date is disabled
  const isDateDisabled = (d: Date): boolean => {
    // End of day timestamp for today/maxDate
    if (typeof disabled === 'function') {
      if (disabled(d)) return true;
    } else if (disabled === true) {
      return true;
    }

    if (maxDate) {
      const max = typeof maxDate === 'string' ? parseLocalDate(maxDate) : new Date(maxDate);
      max.setHours(23, 59, 59, 999);
      if (d.getTime() > max.getTime()) return true;
    }

    if (minDate) {
      const min = typeof minDate === 'string' ? parseLocalDate(minDate) : new Date(minDate);
      min.setHours(0, 0, 0, 0);
      if (d.getTime() < min.getTime()) return true;
    }

    return false;
  };

  // Generate calendar days for viewMonth and viewYear
  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1);
    const startDayOfWeek = firstDayOfMonth.getDay(); // 0 (Sun) - 6 (Sat)
    const daysInCurrentMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{
      date: Date;
      dateStr: string;
      dayNumber: number;
      isCurrentMonth: boolean;
      isDisabled: boolean;
      isWeekend: boolean;
      isSelected: boolean;
      isToday: boolean;
    }> = [];

    const todayStr = formatLocalDate(new Date());

    // 1. Previous month trailing days
    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const dayNum = daysInPrevMonth - i;
      const d = new Date(viewYear, viewMonth - 1, dayNum);
      const dStr = formatLocalDate(d);
      cells.push({
        date: d,
        dateStr: dStr,
        dayNumber: dayNum,
        isCurrentMonth: false,
        isDisabled: isDateDisabled(d),
        isWeekend: isUniversityWeekend(dStr),
        isSelected: value === dStr,
        isToday: todayStr === dStr,
      });
    }

    // 2. Current month days
    for (let day = 1; day <= daysInCurrentMonth; day++) {
      const d = new Date(viewYear, viewMonth, day);
      const dStr = formatLocalDate(d);
      cells.push({
        date: d,
        dateStr: dStr,
        dayNumber: day,
        isCurrentMonth: true,
        isDisabled: isDateDisabled(d),
        isWeekend: isUniversityWeekend(dStr),
        isSelected: value === dStr,
        isToday: todayStr === dStr,
      });
    }

    // 3. Next month leading days (fill up to 35 or 42 grid slots)
    const remainingSlots = 42 - cells.length;
    // Only display 35 slots if current rows fit in 5 rows
    const totalSlots = cells.length > 35 ? 42 : 35;
    const finalRemaining = totalSlots - cells.length;

    for (let day = 1; day <= finalRemaining; day++) {
      const d = new Date(viewYear, viewMonth + 1, day);
      const dStr = formatLocalDate(d);
      cells.push({
        date: d,
        dateStr: dStr,
        dayNumber: day,
        isCurrentMonth: false,
        isDisabled: isDateDisabled(d),
        isWeekend: isUniversityWeekend(dStr),
        isSelected: value === dStr,
        isToday: todayStr === dStr,
      });
    }

    return cells;
  }, [viewYear, viewMonth, value, maxDate, minDate, disabled]);

  // Navigate months
  const handlePrevMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  // Check if next month navigation should be disabled (e.g. next month is strictly in the future)
  const isNextMonthDisabled = useMemo(() => {
    if (!maxDate) return false;
    const max = typeof maxDate === 'string' ? parseLocalDate(maxDate) : new Date(maxDate);
    const firstOfNextMonth = new Date(viewYear, viewMonth + 1, 1);
    return firstOfNextMonth.getTime() > max.getTime();
  }, [viewYear, viewMonth, maxDate]);

  // Select day handler
  const handleSelectDay = (cell: (typeof calendarCells)[0]) => {
    if (cell.isDisabled) return;
    onChange(cell.dateStr);
    setIsOpen(false);
  };

  // Formatted display string for trigger
  const formattedDisplay = useMemo(() => {
    if (!value) return placeholder;
    try {
      const d = parseLocalDate(value);
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const dayOfWeek = days[d.getDay()];
      const monthName = months[d.getMonth()];
      const dayNum = String(d.getDate()).padStart(2, '0');
      const year = d.getFullYear();
      return `${dayOfWeek}, ${monthName} ${dayNum}, ${year}`;
    } catch {
      return value;
    }
  }, [value, placeholder]);

  const effectiveWeekend = propIsWeekend !== undefined ? propIsWeekend : isUniversityWeekend(value);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {/* Hidden real input for form validation */}
      {id && <input type="hidden" id={id} name={id} value={value} />}

      {/* Modern Polished Trigger Button */}
      <button
        type="button"
        onClick={() => {
          if (disabled === true) return;
          setIsOpen(!isOpen);
        }}
        disabled={disabled === true}
        className={`w-full h-10 px-3 rounded-lg bg-white border text-xs font-medium transition-all cursor-pointer flex items-center justify-between gap-2 shadow-2xs select-none ${
          effectiveWeekend
            ? 'border-red-400 ring-2 ring-red-400/20 text-red-900 bg-red-50/20 hover:border-red-500'
            : isOpen
            ? 'border-[#700c2f] ring-2 ring-[#700c2f]/15 text-slate-900 bg-slate-50/50'
            : 'border-slate-300 text-slate-800 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-[#700c2f]/20'
        } ${triggerClassName}`}
      >
        <div className="flex items-center gap-2 truncate">
          <CalendarIcon
            className={`w-3.5 h-3.5 shrink-0 transition-colors ${
              effectiveWeekend ? 'text-red-500' : 'text-[#700c2f]'
            }`}
          />
          <span className={`truncate ${!value ? 'text-slate-400 font-normal' : 'font-medium text-slate-800'}`}>
            {formattedDisplay}
          </span>
        </div>

        {effectiveWeekend ? (
          <span className="shrink-0 text-[10px] font-bold text-red-600 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded uppercase tracking-wider">
            Weekend
          </span>
        ) : (
          <span className="text-[10px] text-slate-400 shrink-0 font-normal">Change</span>
        )}
      </button>

      {/* Modern Popover Calendar Overlay */}
      {isOpen && (
        <div
          className={`absolute ${
            align === 'right' ? 'right-0' : 'left-0'
          } top-full mt-1.5 z-50 w-[300px] sm:w-[315px] bg-white rounded-2xl shadow-2xl border border-slate-200 p-3.5 animate-in fade-in slide-in-from-top-2 duration-150 select-none`}
        >
          {/* Calendar Header with Navigation */}
          <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="Previous Month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="text-center">
              <span className="text-xs font-bold text-slate-800">
                {MONTH_NAMES[viewMonth]} {viewYear}
              </span>
            </div>

            <button
              type="button"
              onClick={handleNextMonth}
              disabled={isNextMonthDisabled}
              className={`p-1 rounded-lg transition-colors ${
                isNextMonthDisabled
                  ? 'text-slate-200 cursor-not-allowed'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer'
              }`}
              aria-label="Next Month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Day of Week Labels */}
          <div className="grid grid-cols-7 gap-1 text-center mb-1">
            {DAY_NAMES_SHORT.map((dayName, idx) => {
              const isWkndCol = idx === 5 || idx === 6; // Friday & Saturday
              return (
                <div
                  key={dayName}
                  className={`text-[10px] font-bold uppercase tracking-wider py-1 ${
                    isWkndCol ? 'text-amber-600/80 font-semibold' : 'text-slate-400'
                  }`}
                  title={isWkndCol ? `${dayName} (University Weekend)` : dayName}
                >
                  {dayName}
                </div>
              );
            })}
          </div>

          {/* Calendar Day Grid */}
          <div className="grid grid-cols-7 gap-1 text-center">
            {calendarCells.map((cell, idx) => {
              const isSelectable = !cell.isDisabled;

              let btnClasses =
                'h-8 text-xs rounded-lg flex items-center justify-center font-medium transition-all relative';

              if (cell.isSelected) {
                // Maroon Theme Selection
                btnClasses += ' bg-[#700c2f] text-white font-bold shadow-sm hover:bg-[#540225]';
              } else if (cell.isDisabled) {
                // Disabled state (future dates or restricted)
                btnClasses += ' text-slate-300 opacity-40 cursor-not-allowed';
              } else if (!cell.isCurrentMonth) {
                // Adjacent month day
                btnClasses += ' text-slate-400 hover:bg-slate-100 cursor-pointer';
              } else if (cell.isWeekend) {
                // University weekend day
                btnClasses +=
                  ' text-amber-700 bg-amber-50/50 hover:bg-amber-100/70 border border-amber-200/40 cursor-pointer';
              } else {
                // Standard active university working day (Sun-Thu)
                btnClasses += ' text-slate-700 hover:bg-slate-100 hover:text-[#700c2f] cursor-pointer';
              }

              if (cell.isToday && !cell.isSelected) {
                btnClasses += ' ring-1 ring-inset ring-[#700c2f]/40 font-bold';
              }

              return (
                <button
                  key={`${cell.dateStr}-${idx}`}
                  type="button"
                  disabled={cell.isDisabled}
                  onClick={() => handleSelectDay(cell)}
                  className={btnClasses}
                  title={
                    cell.isDisabled
                      ? 'Future date (restricted)'
                      : cell.isWeekend
                      ? 'Friday/Saturday: University Weekend'
                      : cell.dateStr
                  }
                >
                  <span>{cell.dayNumber}</span>
                  {cell.isToday && !cell.isSelected && (
                    <span className="absolute bottom-1 w-1 h-1 rounded-full bg-[#700c2f]" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Calendar Footer Hints */}
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
              <span>Fr/Sa: Weekend</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const today = formatLocalDate(new Date());
                onChange(today);
                setViewYear(new Date().getFullYear());
                setViewMonth(new Date().getMonth());
                setIsOpen(false);
              }}
              className="text-[#700c2f] hover:text-[#540225] font-semibold hover:underline cursor-pointer"
            >
              Select Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

