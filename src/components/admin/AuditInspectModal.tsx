'use client';

import React, { useState } from 'react';
import { AuditLog } from '@/types/database';
import {
  formatAuditTimestamp,
  getEventTypeConfig,
  getActorRoleBadgeClass,
} from '@/lib/services/auditService';
import {
  X,
  ShieldCheck,
  Clock,
  ArrowRight,
  Database,
  CheckCircle2,
  Copy,
  Check,
  FileCode,
  AlertTriangle,
} from 'lucide-react';

interface AuditInspectModalProps {
  log: AuditLog | null;
  isOpen: boolean;
  onClose: () => void;
}

// Clean numeric & currency formatter for audit values
function formatAuditDiffValue(key: string, value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return JSON.stringify(value);

  const num = typeof value === 'number' ? value : Number(value);
  if (!isNaN(num) && typeof value !== 'string') {
    const lk = key.toLowerCase();
    // IQD rate or currency: 0 decimal places with commas
    if (lk.includes('iqd')) {
      return `${Math.round(num).toLocaleString('en-US')} IQD`;
    }
    // USD rate or currency: max 2 decimal places
    if (
      lk.includes('usd') ||
      lk.includes('hourly_rate') ||
      lk.includes('rate') ||
      lk.includes('amount') ||
      lk.includes('cost') ||
      lk.includes('cap')
    ) {
      if (Number.isInteger(num)) {
        return num.toLocaleString('en-US');
      }
      return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    // General float: max 2 decimal places
    if (!Number.isInteger(num)) {
      return num.toLocaleString('en-US', { maximumFractionDigits: 2 });
    }
    return num.toLocaleString('en-US');
  }

  // If value is a string representation of a float (e.g. "13.333333333333334")
  if (typeof value === 'string' && /^-?\d+\.\d{3,}$/.test(value)) {
    const parsed = parseFloat(value);
    if (!isNaN(parsed)) {
      return parsed.toLocaleString('en-US', { maximumFractionDigits: 2 });
    }
  }

  return String(value);
}

// Formats boolean permissions cleanly as Enabled (true) in green and Disabled (false) in red/slate
function renderDiffValueBadge(key: string, value: unknown, isPrevious = false) {
  if (value === undefined || value === null) {
    return <span className="text-slate-400 font-mono text-[11px]">—</span>;
  }

  if (typeof value === 'boolean' || value === 'true' || value === 'false') {
    const isTrue = value === true || value === 'true';
    const isLockedKey = key.toLowerCase().includes('lock');
    const trueLabel = isLockedKey ? 'Locked (true)' : 'Enabled (true)';
    const falseLabel = isLockedKey ? 'Unlocked (false)' : 'Disabled (false)';

    if (isTrue) {
      return (
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
            isPrevious
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80 line-through'
              : 'bg-emerald-100 text-emerald-800 border-emerald-300 shadow-2xs'
          }`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
          {trueLabel}
        </span>
      );
    }
    return (
      <span
        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
          isPrevious
            ? 'bg-rose-50 text-rose-700 border-rose-200/80 line-through'
            : 'bg-slate-100 text-slate-700 border-slate-300 shadow-2xs'
        }`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 inline-block" />
        {falseLabel}
      </span>
    );
  }

  const formatted = formatAuditDiffValue(key, value);
  return (
    <span className={isPrevious ? 'line-through text-rose-800' : 'text-emerald-800 font-bold'}>
      {formatted}
    </span>
  );
}

export function AuditInspectModal({ log, isOpen, onClose }: AuditInspectModalProps) {
  const [copied, setCopied] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);

  if (!isOpen || !log) return null;

  const { date, time } = formatAuditTimestamp(log.created_at);
  const eventConfig = getEventTypeConfig(log.action);
  const roleBadgeClass = getActorRoleBadgeClass(log.actor_role);

  const details = log.details || {};
  const oldVals = (
    log.old_values && typeof log.old_values === 'object' && Object.keys(log.old_values).length > 0
      ? log.old_values
      : details.old_values && typeof details.old_values === 'object'
      ? details.old_values
      : null
  ) as Record<string, unknown> | null;

  const newVals = (
    log.new_values && typeof log.new_values === 'object' && Object.keys(log.new_values).length > 0
      ? log.new_values
      : details.new_values && typeof details.new_values === 'object'
      ? details.new_values
      : null
  ) as Record<string, unknown> | null;

  // Filter out keys where String(old_values[key]) === String(new_values[key]) so unchanged properties are strictly hidden
  const allKeys = Array.from(
    new Set([...Object.keys(oldVals || {}), ...Object.keys(newVals || {})])
  );

  const changedDiffKeys = allKeys.filter((k) => {
    const before = oldVals ? oldVals[k] : undefined;
    const after = newVals ? newVals[k] : undefined;
    if (before !== undefined && after !== undefined) {
      if (typeof before === 'object' && typeof after === 'object') {
        return JSON.stringify(before) !== JSON.stringify(after);
      }
      return String(before).trim() !== String(after).trim();
    }
    return true;
  });

  const handleCopyJson = () => {
    navigator.clipboard.writeText(JSON.stringify(log, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((n) => n[0].toUpperCase())
      .join('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-xs"
    >
      <div
        className="relative w-full max-w-3xl max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 flex items-center justify-between px-6 py-3.5 bg-gradient-to-r from-slate-900 to-[#1e293b] text-white">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-amber-300 border border-white/10 shadow-inner shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-headline font-bold text-base sm:text-lg text-white leading-tight">
                  Audit Event Details
                </h3>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] border ${eventConfig.badgeClass}`}
                >
                  {eventConfig.label}
                </span>
              </div>
              <p className="text-xs text-slate-300 font-mono flex items-center gap-1.5 mt-0.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>{date}</span>
                <span className="text-slate-400">•</span>
                <span className="text-amber-300 font-semibold">{time} UTC</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2. Scrollable Body */}
        <div className="flex-1 p-6 space-y-6 overflow-y-auto">
          {/* Metadata Card */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200/80 rounded-xl p-4 text-xs">
            {/* Actor */}
            <div className="space-y-1">
              <span className="text-[11px] uppercase tracking-wider font-bold text-slate-500">
                Performed By
              </span>
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-[#0b1c30] text-white font-bold text-[11px] flex items-center justify-center shrink-0">
                  {getInitials(log.actor_name)}
                </div>
                <div className="truncate">
                  <p className="font-bold text-slate-900 truncate">{log.actor_name}</p>
                  <span
                    className={`inline-block px-1.5 py-0.2 rounded text-[10px] font-bold ${roleBadgeClass}`}
                  >
                    {log.actor_role}
                  </span>
                </div>
              </div>
            </div>

            {/* Target Subject */}
            <div className="space-y-1">
              <span className="text-[11px] uppercase tracking-wider font-bold text-slate-500">
                Target Entity
              </span>
              <p className="font-bold text-slate-900 truncate">
                {log.target_label || details.target_name || details.course_code || 'System Configuration'}
              </p>
              <p className="text-[11px] text-slate-500 font-mono truncate">
                Type: <span className="font-semibold text-slate-700">{log.entity_type}</span>
              </p>
            </div>

            {/* Entity UUID */}
            <div className="space-y-1">
              <span className="text-[11px] uppercase tracking-wider font-bold text-slate-500">
                Entity Identifier
              </span>
              <p className="font-mono text-[11px] text-slate-700 bg-white border border-slate-200 rounded px-2 py-1 select-all truncate">
                {log.entity_id}
              </p>
            </div>
          </div>

          {/* Change Summary Box */}
          {(log.summary || details.change_summary) && (
            <div className="bg-amber-50/50 border border-amber-200/70 rounded-xl p-3.5 flex items-start gap-3">
              <div className="w-5 h-5 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="text-xs font-bold text-amber-950 uppercase tracking-wide">
                  Change Summary
                </span>
                <p className="text-sm font-semibold text-amber-900 mt-0.5 leading-snug">
                  {log.summary || details.change_summary}
                </p>
              </div>
            </div>
          )}

          {/* Rejection Notice if applicable */}
          {details.rejection_reason && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-start gap-3">
              <div className="w-5 h-5 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="text-xs font-bold text-rose-950 uppercase tracking-wide">
                  Rejection Reason Given
                </span>
                <p className="text-sm text-rose-800 mt-0.5 leading-relaxed">
                  &ldquo;{details.rejection_reason}&rdquo;
                </p>
              </div>
            </div>
          )}

          {/* Side-by-Side State Diff */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h4 className="font-headline font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-slate-400" />
                <span>State Transition Diff (old_values vs new_values)</span>
              </h4>
              <button
                type="button"
                onClick={() => setShowRawJson(!showRawJson)}
                className="text-xs font-semibold text-[#540225] hover:text-[#721c3b] flex items-center gap-1 cursor-pointer"
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>{showRawJson ? 'Hide Raw JSON' : 'View Full JSON'}</span>
              </button>
            </div>

            {/* Split Comparison Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Previous State */}
              <div className="bg-rose-50/40 border border-rose-200/70 rounded-xl p-4">
                <div className="flex items-center justify-between pb-2 mb-3 border-b border-rose-200/50">
                  <span className="text-xs font-bold text-rose-900 uppercase tracking-wider">
                    Previous State (old_values)
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-semibold">
                    Before
                  </span>
                </div>
                {oldVals && changedDiffKeys.some((k) => k in oldVals) ? (
                  <dl className="space-y-2">
                    {changedDiffKeys
                      .filter((k) => k in oldVals)
                      .map((k) => (
                        <div key={k} className="flex items-baseline justify-between text-xs gap-2">
                          <dt className="text-slate-600 font-medium capitalize truncate max-w-[50%]">
                            {k.replace(/_/g, ' ')}:
                          </dt>
                          <dd className="font-mono text-[11px] truncate">
                            {renderDiffValueBadge(k, oldVals[k], true)}
                          </dd>
                        </div>
                      ))}
                  </dl>
                ) : (
                  <div className="py-6 text-center text-xs text-slate-400 italic">
                    No prior state (Initial creation or submission)
                  </div>
                )}
              </div>

              {/* New State */}
              <div className="bg-emerald-50/40 border border-emerald-200/70 rounded-xl p-4">
                <div className="flex items-center justify-between pb-2 mb-3 border-b border-emerald-200/50">
                  <span className="text-xs font-bold text-emerald-900 uppercase tracking-wider">
                    New State (new_values)
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                    After
                  </span>
                </div>
                {newVals && changedDiffKeys.some((k) => k in newVals) ? (
                  <dl className="space-y-2">
                    {changedDiffKeys
                      .filter((k) => k in newVals)
                      .map((k) => (
                        <div key={k} className="flex items-baseline justify-between text-xs gap-2">
                          <dt className="text-slate-600 font-medium capitalize truncate max-w-[50%]">
                            {k.replace(/_/g, ' ')}:
                          </dt>
                          <dd className="font-mono text-[11px] truncate">
                            {renderDiffValueBadge(k, newVals[k], false)}
                          </dd>
                        </div>
                      ))}
                  </dl>
                ) : (
                  <div className="py-6 text-center text-xs text-slate-400 italic">
                    No new values captured
                  </div>
                )}
              </div>
            </div>

            {/* Field Diff Breakdown */}
            {changedDiffKeys.length > 0 && (
              <div className="mt-3 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3">Field</th>
                      <th className="py-2.5 px-3">Original Value</th>
                      <th className="py-2.5 px-1 text-center"></th>
                      <th className="py-2.5 px-3">Updated Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {changedDiffKeys.map((k) => {
                      const before = oldVals ? oldVals[k] : undefined;
                      const after = newVals ? newVals[k] : undefined;
                      return (
                        <tr key={k} className="hover:bg-slate-50/50">
                          <td className="py-2.5 px-3 font-semibold text-slate-800 font-sans">
                            {k.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2.5 px-3">
                            {renderDiffValueBadge(k, before, true)}
                          </td>
                          <td className="py-2.5 px-1 text-center text-slate-400">
                            <ArrowRight className="w-3.5 h-3.5 inline" />
                          </td>
                          <td className="py-2.5 px-3 font-bold">
                            {renderDiffValueBadge(k, after, false)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Raw JSON viewer */}
            {showRawJson && (
              <div className="mt-4 relative bg-slate-900 rounded-xl p-4 text-slate-100 font-mono text-xs overflow-x-auto max-h-60 border border-slate-800 shadow-inner">
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="absolute top-3 right-3 px-2 py-1 bg-white/10 hover:bg-white/20 text-white rounded text-[11px] font-sans flex items-center gap-1 cursor-pointer transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy JSON'}</span>
                </button>
                <pre>{JSON.stringify(log, null, 2)}</pre>
              </div>
            )}
          </div>
        </div>

        {/* 3. Pinned Bottom Footer */}
        <div className="shrink-0 flex items-center justify-between px-6 py-3.5 bg-slate-50 border-t border-slate-200">
          <p className="text-xs text-slate-400 font-mono">
            Log Record ID: {log.id}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-sm hover:shadow transition-all cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
