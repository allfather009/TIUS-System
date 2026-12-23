'use client';

import React, { useState, useEffect } from 'react';
import { AuditLog } from '@/types/database';
import {
  formatActorRoleLabel,
  formatAuditCurrencyText,
  formatAuditRowSummary,
  formatAuditTargetLabel,
  getActorRoleBadgeClass,
  getEventTypeConfig,
} from '@/lib/services/auditService';
import { roundUsd } from '@/lib/utils/currency';
import { BAGHDAD_TIME_ZONE, parsePayrollCycleKey } from '@/lib/utils';
import {
  X,
  ShieldCheck,
  Clock,
  ArrowRight,
  Copy,
  Check,
  FileCode,
  AlertTriangle,
  Info,
  ListChecks,
} from 'lucide-react';

interface AuditInspectModalProps {
  log: AuditLog | null;
  isOpen: boolean;
  onClose: () => void;
}

const CONTEXT_METADATA_KEYS = new Set([
  'course',
  'course_code',
  'hours',
  'payroll_cycle',
  'total_payout',
  'total_iqd',
  'payout_iqd',
  'gross_iqd',
  'date',
]);

const ENTITY_TYPE_LABELS: Record<string, string> = {
  system_setting: 'System Setting',
  system_settings: 'System Setting',
  timesheet: 'Timesheet',
  timesheets: 'Timesheet',
  academic_rate: 'Academic Rate',
  academic_rates: 'Academic Rate',
  user: 'User Profile',
  users: 'User Profile',
  role_permission: 'Role Permissions',
  role_permissions: 'Role Permissions',
  payroll_cycle: 'Payroll Cycle',
  payroll_settings: 'Payroll Cycle',
  faculty: 'Faculty',
  department: 'Department',
  course: 'Course',
  stage: 'Academic Stage',
};

const FIELD_LABELS: Record<string, string> = {
  exchange_rate: 'Exchange Rate',
  base_currency: 'Base Currency',
  hourly_rate: 'Hourly Rate',
  hourly_rate_iqd: 'Hourly Rate (IQD)',
  academic_title: 'Academic Title',
  title: 'Academic Title',
  weekly_cap: 'Weekly Cap',
  max_weekly_hours: 'Weekly Cap',
  status: 'Status',
  previous_status: 'Previous Status',
  new_status: 'New Status',
  payroll_cycle: 'Payroll Cycle',
  total_payout: 'Total Payout',
  total_iqd: 'Total Payout',
  payout_iqd: 'Total Payout',
  gross_iqd: 'Total Payout',
  course: 'Course',
  course_code: 'Course',
  hours: 'Hours',
  date: 'Class Date',
  rejection_reason: 'Rejection Reason',
  dean_endorsement_note: 'Dean Endorsement Note',
  is_active: 'Policy Status',
  is_locked: 'Cycle Lock Status',
  auto_lock: 'Automatic Rolling Cycle',
  department_id: 'Department',
  managed_faculty_id: 'Managed Faculty',
  managed_department_ids: 'Managed Departments',
  role: 'Primary Role',
  roles: 'Assigned Roles',
  iqd_cash_rounding_step: 'IQD Cash Rounding Step',
  acting_dean_coverage_enabled: 'Acting Dean Coverage',
  acting_dean_covered_faculty_ids: 'Covered Faculties',
  finance_can_edit_exchange: 'Finance Edit Exchange',
  coordinator_can_view_currency: 'Coordinator View Currency',
  updated_users_count: 'Updated Faculty Profiles',
};

const STATUS_LABELS: Record<string, string> = {
  APPROVED: 'Approved',
  APPROVED_BY_COORDINATOR: 'Approved',
  APPROVED_BY_HOD: 'Approved',
  PAID: 'Paid',
  PENDING: 'Pending',
  PENDING_DEAN: 'Pending Dean',
  PENDING_COORDINATOR: 'Pending Coordinator',
  PENDING_HOD_APPROVAL: 'Pending HoD',
  REJECTED: 'Rejected',
  REJECTED_BY_DEAN: 'Rejected by Dean',
  REJECTED_BY_COORDINATOR: 'Rejected by Coordinator',
  REJECTED_BY_HOD: 'Rejected by HoD',
  EXPIRED: 'Expired',
};

function formatEntityTypeLabel(entityType?: string | null): string {
  const raw = String(entityType || '').trim();
  if (!raw) return 'System Record';
  const key = raw.toLowerCase();
  if (ENTITY_TYPE_LABELS[key]) return ENTITY_TYPE_LABELS[key];
  return raw
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatFieldLabel(key: string): string {
  const lower = key.toLowerCase().trim();
  if (FIELD_LABELS[lower]) return FIELD_LABELS[lower];
  // Preserve already-clean module titles (e.g. "Reports & Analytics (/admin/reports)")
  if (key.includes(' ') || key.includes('(')) return key;
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function isEmptyDiffValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  return false;
}

function areDiffValuesEqual(a: unknown, b: unknown): boolean {
  if (isEmptyDiffValue(a) && isEmptyDiffValue(b)) return true;
  if (a === b) return true;
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return String(a ?? '').trim() === String(b ?? '').trim();
}

function formatBaghdadTimestamp(isoString: string): { display: string; utcIso: string } {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) {
      return { display: '—', utcIso: '' };
    }
    const datePart = new Intl.DateTimeFormat('en-US', {
      timeZone: BAGHDAD_TIME_ZONE,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
    const timePart = new Intl.DateTimeFormat('en-US', {
      timeZone: BAGHDAD_TIME_ZONE,
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(d);

    return {
      display: `${datePart} • ${timePart} (UTC+3)`,
      utcIso: `UTC: ${d.toISOString()}`,
    };
  } catch {
    return { display: '—', utcIso: '' };
  }
}

function formatAuditValueText(key: string, value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string' && value.trim() === '') return '—';

  const lk = key.toLowerCase();

  // Booleans
  if (typeof value === 'boolean') {
    if (lk.includes('lock')) return value ? 'Locked' : 'Unlocked';
    if (lk === 'is_active') return value ? 'Active' : 'Inactive';
    return value ? 'Enabled' : 'Disabled';
  }

  // Arrays (e.g. roles, managed_department_ids)
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None';
    if (lk === 'roles') {
      return value.map((r) => formatActorRoleLabel(String(r))).join(', ');
    }
    return value.map((item) => String(item)).join(', ');
  }

  if (typeof value === 'object') {
    return JSON.stringify(value);
  }

  // Status enum formatting
  if (lk.includes('status')) {
    const up = String(value).trim().toUpperCase();
    if (STATUS_LABELS[up]) return STATUS_LABELS[up];
    return String(value)
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  // Role enum formatting
  if (lk === 'role' || lk === 'actor_role') {
    return formatActorRoleLabel(String(value));
  }

  // Payroll cycle formatting
  if (lk === 'payroll_cycle' && typeof value === 'string') {
    const parsed = parsePayrollCycleKey(value);
    if (parsed) return parsed.rangeLabel;
  }

  // Numeric & canonical currency formatting
  const numericVal =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())
      ? Number(value.trim())
      : NaN;

  if (Number.isFinite(numericVal)) {
    if (lk === 'exchange_rate') {
      return numericVal >= 5000
        ? `${Math.round(numericVal).toLocaleString('en-US')} IQD / $100`
        : `${Math.round(numericVal).toLocaleString('en-US')} IQD / $1`;
    }
    if (lk === 'hours') {
      return `${numericVal.toFixed(1)} hrs`;
    }
    if (lk === 'weekly_cap' || lk === 'max_weekly_hours') {
      return `${numericVal.toFixed(1)} hrs/wk`;
    }
    if (
      lk.includes('iqd') ||
      lk === 'total_payout' ||
      lk.includes('payout') ||
      lk.includes('gross')
    ) {
      return `${Math.round(numericVal).toLocaleString('en-US')} IQD`;
    }
    if (lk === 'hourly_rate' || lk.includes('rate')) {
      if (numericVal > 1000) {
        return `${Math.round(numericVal).toLocaleString('en-US')} IQD/hr`;
      }
      return `$${roundUsd(numericVal).toFixed(2)}/hr`;
    }
    if (!Number.isInteger(numericVal)) {
      return roundUsd(numericVal).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    }
    return numericVal.toLocaleString('en-US');
  }

  return formatAuditCurrencyText(String(value));
}

function renderFormattedDiffCell(key: string, value: unknown, isOriginal = false) {
  if (isEmptyDiffValue(value)) {
    return <span className="text-slate-400 font-mono text-[11px]">—</span>;
  }

  if (typeof value === 'boolean') {
    const label = formatAuditValueText(key, value);
    if (value) {
      return (
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
            isOriginal
              ? 'bg-slate-100 text-slate-600 border-slate-200'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
          }`}
        >
          {label}
        </span>
      );
    }
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
          isOriginal
            ? 'bg-slate-100 text-slate-600 border-slate-200'
            : 'bg-rose-50 text-rose-700 border-rose-200'
        }`}
      >
        {label}
      </span>
    );
  }

  const lk = key.toLowerCase();
  const formatted = formatAuditValueText(key, value);

  if (lk.includes('status')) {
    const up = String(value).trim().toUpperCase();
    const isPositive = up === 'PAID' || up === 'APPROVED';
    const isRejected = up.startsWith('REJECTED');
    const pillClass = isOriginal
      ? 'bg-slate-100 text-slate-700 border-slate-200'
      : isPositive
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : isRejected
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-amber-50 text-amber-800 border-amber-200';
    return (
      <span
        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${pillClass}`}
      >
        {formatted}
      </span>
    );
  }

  return (
    <span
      className={
        isOriginal
          ? 'text-slate-600 font-mono text-[11px]'
          : 'text-slate-900 font-mono font-bold text-[11px]'
      }
    >
      {formatted}
    </span>
  );
}

export function AuditInspectModal({ log, isOpen, onClose }: AuditInspectModalProps) {
  const [copiedKey, setCopiedKey] = useState<'entity' | 'log' | 'json' | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);

  // Reset modal local state on open/change and bind Escape key
  useEffect(() => {
    setShowRawJson(false);
    setCopiedKey(null);
  }, [log?.id, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !log) return null;

  const { display: baghdadTimeDisplay, utcIso } = formatBaghdadTimestamp(log.created_at);
  const eventConfig = getEventTypeConfig(log.action, log.entity_type);
  const roleLabel = formatActorRoleLabel(log.actor_role);
  const roleBadgeClass = getActorRoleBadgeClass(log.actor_role);
  const target = formatAuditTargetLabel(log);
  const entityTypeLabel = formatEntityTypeLabel(log.entity_type);
  const cleanSummary = formatAuditRowSummary(log);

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

  const allKeys = Array.from(
    new Set([...Object.keys(oldVals || {}), ...Object.keys(newVals || {})])
  );

  const isStatusTransitionEvent = Boolean(
    (oldVals && 'status' in oldVals) || (newVals && 'status' in newVals)
  );

  // Separate real Field Changes from read-only Record Context metadata,
  // and filter out empty/unchanged noise rows (e.g. null -> null).
  const fieldChanges: Array<{ key: string; before: unknown; after: unknown }> = [];
  const contextItems: Array<{ label: string; value: string }> = [];

  for (const k of allKeys) {
    const before = oldVals ? oldVals[k] : undefined;
    const after = newVals ? newVals[k] : undefined;
    const lk = k.toLowerCase();

    // Skip rows where both sides are empty (null / undefined / '')
    if (isEmptyDiffValue(before) && isEmptyDiffValue(after)) {
      continue;
    }

    // If field is unchanged: surface recognized metadata keys in Record Context, hide others
    if (areDiffValuesEqual(before, after)) {
      if (CONTEXT_METADATA_KEYS.has(lk) && !isEmptyDiffValue(after ?? before)) {
        contextItems.push({
          label: formatFieldLabel(k),
          value: formatAuditValueText(k, after ?? before),
        });
      }
      continue;
    }

    // If a read-only metadata field (e.g. course, hours) exists only in new_values on a status transition,
    // display it cleanly in Record Context rather than as a misleading "- -> CE102" addition
    if (isStatusTransitionEvent && CONTEXT_METADATA_KEYS.has(lk) && isEmptyDiffValue(before)) {
      contextItems.push({
        label: formatFieldLabel(k),
        value: formatAuditValueText(k, after),
      });
      continue;
    }

    fieldChanges.push({ key: k, before, after });
  }

  const handleCopy = (kind: 'entity' | 'log' | 'json', text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(kind);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === kind ? null : prev));
    }, 1800);
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((n) => n[0].toUpperCase())
      .join('');
  };

  const rejectionReasonText =
    details.rejection_reason &&
    String(details.rejection_reason).trim() &&
    !/^no reason specified$/i.test(String(details.rejection_reason).trim())
      ? String(details.rejection_reason).trim()
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-event-details-title"
      onClick={onClose}
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        className="relative w-full max-w-2xl max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1. Crisp Institutional White Header (matching /admin/rates modals) */}
        <div className="shrink-0 flex items-start justify-between gap-4 px-6 py-4 bg-white border-b border-slate-200">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#540225]/8 text-[#540225] border border-[#540225]/15 flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2">
                <h3
                  id="audit-event-details-title"
                  className="font-headline font-bold text-base sm:text-lg text-[#0b1c30] leading-tight"
                >
                  Audit Event Details
                </h3>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] border ${eventConfig.badgeClass}`}
                >
                  {eventConfig.label}
                </span>
              </div>
              <p
                title={utcIso}
                className="text-xs text-slate-500 flex items-center gap-1.5 mt-1 font-medium tabular-nums"
              >
                <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>{baghdadTimeDisplay}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* 2. Scrollable Body */}
        <div className="flex-1 px-6 py-5 space-y-5 overflow-y-auto">
          {/* Metadata Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 bg-slate-50/80 border border-slate-200/80 rounded-xl p-4 text-xs">
            {/* Actor */}
            <div className="space-y-1.5 min-w-0">
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500 block">
                Performed By
              </span>
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-full bg-[#0b1c30] text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                  {getInitials(log.actor_name)}
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 truncate" title={log.actor_name}>
                    {log.actor_name}
                  </p>
                  <span
                    className={`inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold mt-0.5 ${roleBadgeClass}`}
                  >
                    {roleLabel}
                  </span>
                </div>
              </div>
            </div>

            {/* Target Entity */}
            <div className="space-y-1 min-w-0">
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500 block">
                Target Entity
              </span>
              <p
                className="font-bold text-slate-900 line-clamp-2 break-words leading-snug"
                title={target.full}
              >
                {target.display}
              </p>
              <p className="text-[11px] text-slate-500">
                Category: <span className="font-semibold text-slate-700">{entityTypeLabel}</span>
              </p>
            </div>

            {/* Entity Identifier with One-Click Copy */}
            <div className="space-y-1 min-w-0">
              <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500 block">
                Entity Identifier
              </span>
              <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1">
                <span
                  title={log.entity_id}
                  className="font-mono text-[11px] text-slate-700 select-all truncate flex-1"
                >
                  {log.entity_id}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('entity', log.entity_id)}
                  title="Copy Entity Identifier"
                  aria-label="Copy Entity Identifier"
                  className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
                >
                  {copiedKey === 'entity' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Concise Change Summary Callout */}
          {cleanSummary && (
            <div className="bg-slate-50 border border-slate-200/90 rounded-xl px-4 py-3 flex items-start gap-3">
              <div className="w-5 h-5 rounded-full bg-[#540225]/10 text-[#540225] flex items-center justify-center shrink-0 mt-0.5">
                <Info className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Change Summary
                </span>
                <p className="text-xs sm:text-sm font-semibold text-slate-900 mt-0.5 leading-snug">
                  {cleanSummary}
                </p>
              </div>
            </div>
          )}

          {/* Rejection Reason Notice (if applicable) */}
          {rejectionReasonText && (
            <div className="bg-rose-50/70 border border-rose-200 rounded-xl px-4 py-3 flex items-start gap-3">
              <div className="w-5 h-5 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="text-[10px] font-bold text-rose-800 uppercase tracking-wider block">
                  Rejection Reason
                </span>
                <p className="text-xs sm:text-sm text-rose-900 mt-0.5 leading-relaxed">
                  &ldquo;{rejectionReasonText}&rdquo;
                </p>
              </div>
            </div>
          )}

          {/* Compact Record Context Strip (read-only metadata fields kept out of diff noise) */}
          {contextItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3.5 py-2.5 rounded-xl bg-slate-50/80 border border-slate-200/70 text-xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Record Context:
              </span>
              {contextItems.map((item, idx) => (
                <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1 text-slate-700">
                  <span className="text-slate-500 font-medium">{item.label}:</span>
                  <span className="font-mono font-semibold text-slate-900 text-[11px]">
                    {item.value}
                  </span>
                  {idx < contextItems.length - 1 && (
                    <span className="text-slate-300 ml-2">•</span>
                  )}
                </span>
              ))}
            </div>
          )}

          {/* Single Clean Field Changes Table + View Full JSON Toggle */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h4 className="font-headline font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <ListChecks className="w-3.5 h-3.5 text-[#540225]" />
                <span>Field Changes</span>
              </h4>
              <button
                type="button"
                onClick={() => setShowRawJson(!showRawJson)}
                className="text-xs font-semibold text-[#540225] hover:text-[#721c3b] flex items-center gap-1 cursor-pointer transition-colors"
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>{showRawJson ? 'Hide Full JSON' : 'View Full JSON'}</span>
              </button>
            </div>

            {fieldChanges.length > 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold">
                    <tr>
                      <th className="py-2.5 px-3.5">Field</th>
                      <th className="py-2.5 px-3.5">Original Value</th>
                      <th className="py-2.5 px-1 text-center w-6"></th>
                      <th className="py-2.5 px-3.5">Updated Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fieldChanges.map(({ key, before, after }) => (
                      <tr key={key} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-2.5 px-3.5 font-semibold text-slate-800">
                          {formatFieldLabel(key)}
                        </td>
                        <td className="py-2.5 px-3.5">
                          {renderFormattedDiffCell(key, before, true)}
                        </td>
                        <td className="py-2.5 px-1 text-center text-slate-400">
                          <ArrowRight className="w-3.5 h-3.5 inline" />
                        </td>
                        <td className="py-2.5 px-3.5">
                          {renderFormattedDiffCell(key, after, false)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-5 text-center text-xs text-slate-500">
                No field-level value transitions recorded for this event. Use{' '}
                <button
                  type="button"
                  onClick={() => setShowRawJson(true)}
                  className="font-semibold text-[#540225] hover:underline cursor-pointer"
                >
                  View Full JSON
                </button>{' '}
                for raw payload metadata.
              </div>
            )}

            {/* Collapsible Raw JSON Viewer */}
            {showRawJson && (
              <div className="mt-3 relative bg-slate-900 rounded-xl p-4 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-60 border border-slate-800">
                <button
                  type="button"
                  onClick={() => handleCopy('json', JSON.stringify(log, null, 2))}
                  className="absolute top-3 right-3 px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-lg text-[11px] font-sans font-medium flex items-center gap-1 cursor-pointer transition-colors"
                >
                  {copiedKey === 'json' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'json' ? 'Copied' : 'Copy JSON'}</span>
                </button>
                <pre>{JSON.stringify(log, null, 2)}</pre>
              </div>
            )}
          </div>
        </div>

        {/* 3. Pinned Institutional Footer */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-6 py-3.5 bg-slate-50/80 border-t border-slate-200">
          <div className="flex items-center gap-1.5 min-w-0 text-xs text-slate-500">
            <span className="font-medium shrink-0">Log Record ID:</span>
            <span
              title={log.id}
              className="font-mono text-[11px] text-slate-700 truncate select-all"
            >
              {log.id}
            </span>
            <button
              type="button"
              onClick={() => handleCopy('log', log.id)}
              title="Copy Log Record ID"
              aria-label="Copy Log Record ID"
              className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
            >
              {copiedKey === 'log' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white font-bold text-xs shadow-2xs transition-colors cursor-pointer shrink-0"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
