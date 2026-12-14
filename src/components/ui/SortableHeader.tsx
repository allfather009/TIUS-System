'use client';

import React from 'react';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import type { SortConfig } from '@/hooks/useTableSort';

export interface SortableHeaderProps<K extends string = string> {
  label: React.ReactNode;
  sortKey: K;
  sortConfig: SortConfig<K> | null;
  onSort: (key: K) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
  buttonClassName?: string;
}

export function SortableHeader<K extends string = string>({
  label,
  sortKey,
  sortConfig,
  onSort,
  align = 'left',
  className = '',
  buttonClassName = '',
}: SortableHeaderProps<K>) {
  const isActive = sortConfig?.key === sortKey;
  const direction = isActive ? sortConfig?.direction : null;

  const ariaSort: 'ascending' | 'descending' | 'none' =
    direction === 'asc'
      ? 'ascending'
      : direction === 'desc'
      ? 'descending'
      : 'none';

  const alignClasses =
    align === 'right'
      ? 'justify-end ml-auto text-right'
      : align === 'center'
      ? 'justify-center mx-auto text-center'
      : 'justify-start text-left';

  return (
    <th
      aria-sort={ariaSort}
      className={className}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1.5 uppercase tracking-wider font-semibold transition-colors cursor-pointer select-none group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#721c3b]/30 rounded ${alignClasses} ${
          isActive
            ? 'text-[#540225]'
            : 'text-inherit hover:text-slate-700'
        } ${buttonClassName}`}
        title={
          isActive
            ? `Sorted ${direction === 'asc' ? 'ascending' : 'descending'} — click to change sort`
            : 'Click to sort'
        }
      >
        <span>{label}</span>
        {direction === 'asc' ? (
          <ArrowUp className="w-3.5 h-3.5 text-[#540225] shrink-0" aria-hidden="true" />
        ) : direction === 'desc' ? (
          <ArrowDown className="w-3.5 h-3.5 text-[#540225] shrink-0" aria-hidden="true" />
        ) : (
          <ArrowUpDown
            className="w-3 h-3 text-slate-400/75 group-hover:text-slate-600 shrink-0 transition-colors"
            aria-hidden="true"
          />
        )}
      </button>
    </th>
  );
}
