'use client';

import React from 'react';
import { Clock } from 'lucide-react';

interface ExpiredStatusBadgeProps {
  compact?: boolean;
  title?: string;
}

export function ExpiredStatusBadge({ compact = false, title }: ExpiredStatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-slate-100 text-slate-600 border border-slate-300 font-semibold shrink-0 shadow-2xs ${
        compact ? 'px-2.5 h-7 text-[11px] font-bold' : 'px-2.5 py-1 text-xs'
      }`}
      title={title || 'Expired because the billing cycle closed before final approval'}
    >
      <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      <span>Expired (Cycle Closed)</span>
    </span>
  );
}
