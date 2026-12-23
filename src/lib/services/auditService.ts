import { AuditCategory, AuditFilterParams, AuditKpiMetrics, AuditLog, UserRole } from '@/types/database';
import { roundUsd } from '@/lib/utils/currency';

export type ExclusiveAuditCategory = Exclude<AuditCategory, 'ALL'>;

export const EMPTY_AUDIT_METRICS: AuditKpiMetrics = {
  totalEvents: 0,
  workflowDecisions: 0,
  roleModifications: 0,
  financialChanges: 0,
  structureChanges: 0,
};

/**
 * Single deterministic, strictly mutually exclusive audit event classifier.
 * Guarantees every event maps to exactly ONE category so:
 *   Timesheet Workflow + Roles & Governance + Finance & Rates + System & Structure === All Events
 */
export function getAuditCategory(
  event: Pick<AuditLog, 'action' | 'action_type' | 'entity_type' | 'category'>
): ExclusiveAuditCategory {
  const act = String(event.action_type || event.action || '')
    .trim()
    .toUpperCase();
  const entity = String(event.entity_type || '')
    .trim()
    .toLowerCase();

  // 1. Timesheet Workflow (submissions, edits, Dean endorsements, Coordinator decisions, & payroll disbursals)
  if (
    act === 'REQUEST_SUBMITTED' ||
    act === 'REQUEST_RESUBMITTED' ||
    act === 'REQUEST_EDITED' ||
    act === 'SUBMIT' ||
    act === 'DEAN_APPROVED' ||
    act === 'DEAN_REJECTED' ||
    act === 'STATUS_APPROVED' ||
    act === 'STATUS_REJECTED' ||
    act === 'APPROVE_REQUEST' ||
    act === 'BATCH_APPROVE_REQUEST' ||
    act === 'REJECT_REQUEST' ||
    act === 'MARK_PAID_DISBURSAL' ||
    act === 'PAYROLL_DISBURSED' ||
    entity === 'timesheet'
  ) {
    return 'WORKFLOW';
  }

  // 2. Roles & Governance (roles, weekly caps, faculty titles, user accounts, & permissions)
  if (
    act === 'USER_GOVERNANCE_UPDATED' ||
    act === 'ROLE_UPDATED' ||
    act === 'USER_CREATED' ||
    act === 'USER_DELETED' ||
    act === 'PERMISSIONS_UPDATED' ||
    act === 'USER_OVERRIDE_UPDATED' ||
    act.includes('GOVERNANCE') ||
    act.includes('PERMISSION') ||
    act.includes('OVERRIDE') ||
    act.includes('ROLE') ||
    entity === 'user' ||
    entity === 'role_permissions'
  ) {
    return 'GOVERNANCE';
  }

  // 3. Finance & Rates (academic rates, currency/exchange rates, & billing cycle/lockout settings)
  if (
    act === 'RATE_MODIFIED' ||
    act === 'RATE_UPDATED' ||
    act === 'RATE_CREATED' ||
    act === 'RATE_DELETED' ||
    act === 'EXCHANGE_RATE_UPDATED' ||
    act === 'CURRENCY_UPDATED' ||
    act === 'CYCLE_LOCK_CHANGED' ||
    act === 'CYCLE_UPDATED' ||
    act === 'PAYROLL_CYCLE_UPDATED' ||
    act === 'BILLING_CYCLE_CLOSED' ||
    act.includes('RATE') ||
    act.includes('CURRENCY') ||
    act.includes('EXCHANGE') ||
    act.includes('CYCLE') ||
    entity === 'academic_rate' ||
    entity === 'payroll_cycle' ||
    entity === 'system_setting'
  ) {
    return 'FINANCE';
  }

  // 4. System & Structure (academic structure, batch imports, and any other administrative event)
  return 'STRUCTURE';
}

/**
 * Formats raw uppercase DB role enums (including dual roles like "DEAN + HOD")
 * into clean human-readable institutional labels.
 */
export function formatActorRoleLabel(role?: string | null): string {
  const raw = String(role || '').trim();
  if (!raw) return 'System';

  const mapSingle = (token: string): string => {
    const clean = token.trim().toUpperCase().replace(/\s+/g, '_');
    switch (clean) {
      case 'SUPER_ADMIN':
        return 'Super Admin';
      case 'IT_ADMIN':
        return 'IT Admin';
      case 'COORDINATOR':
        return 'Coordinator';
      case 'ACCOUNTANT':
      case 'FINANCE':
        return 'Finance';
      case 'DEAN':
        return 'Dean';
      case 'VICE_DEAN':
        return 'Vice Dean';
      case 'HOD':
        return 'HoD';
      case 'TEACHER':
      case 'FACULTY':
        return 'Faculty';
      default:
        return token
          .trim()
          .replace(/_/g, ' ')
          .toLowerCase()
          .replace(/\b\w/g, (c) => c.toUpperCase());
    }
  };

  if (raw.includes('+')) {
    return raw
      .split('+')
      .map(mapSingle)
      .filter(Boolean)
      .join(' + ');
  }
  return mapSingle(raw);
}

/**
 * Formats raw target/entity labels into clean, concise institutional labels without awkward truncation.
 */
export function formatAuditTargetLabel(log: AuditLog): { display: string; full: string } {
  const rawTarget = String(
    log.target_label ||
      log.details?.target_name ||
      log.details?.course_code ||
      (log.entity_type === 'system_setting' ? 'University Settings' : log.entity_type || 'System')
  )
    .replace(/\s{2,}/g, ' ')
    .trim();

  let display = rawTarget;

  if (/^University Base Currency Exchange$/i.test(display)) {
    display = 'Base Currency Exchange Rate';
  } else if (/^Role Permissions:\s*Finance\s*&\s*Payroll$/i.test(display)) {
    display = 'Role Permissions: Finance';
  } else if (/^Role Permissions:\s*Academic Coordinator$/i.test(display)) {
    display = 'Role Permissions: Coordinator';
  } else if (/^Role Permissions:\s*Head of Department$/i.test(display)) {
    display = 'Role Permissions: HoD';
  } else if (/^Permission Override:\s*/i.test(display)) {
    display = display.replace(/^Permission Override:\s*/i, 'Override: ');
  } else if (/^University Payroll Cycle$/i.test(display)) {
    display = 'Payroll Cycle Settings';
  }

  return { display, full: rawTarget };
}

/**
 * Normalizes unrounded floating-point USD/IQD rate strings in audit summaries
 * (e.g. "$8.77193/hr" -> "$8.77/hr", "$8.223684/hr" -> "$8.22/hr", "150000 IQD" -> "150,000 IQD").
 */
export function formatAuditCurrencyText(text: string): string {
  if (!text) return '';

  // 1. Clean USD figures with excess decimals (e.g. $8.77193 or $8.223684 -> $8.77 / $8.22)
  //    Preserve clean whole-dollar clearing benchmarks like "$100" in "IQD/$100 USD"
  let formatted = text.replace(/\$(\d[\d,]*\.\d+)/g, (match, numStr: string) => {
    const num = Number(numStr.replace(/,/g, ''));
    if (!Number.isFinite(num)) return match;
    const rounded = roundUsd(num);
    return `$${rounded.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  });

  // 2. Clean raw IQD figures (decimals or missing commas) e.g. "22000.00 IQD" or "150000 IQD" -> "22,000 IQD"
  formatted = formatted.replace(/\b(\d{4,}(?:\.\d+)?)\s*IQD\b/g, (match, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isFinite(num)) return match;
    return `${Math.round(num).toLocaleString('en-US')} IQD`;
  });

  // 3. Clean "IQD 22000.5" prefix form
  formatted = formatted.replace(/\bIQD\s*(\d{4,}(?:\.\d+)?)\b/g, (match, numStr: string) => {
    const num = Number(numStr);
    if (!Number.isFinite(num)) return match;
    return `IQD ${Math.round(num).toLocaleString('en-US')}`;
  });

  return formatted.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Produces a concise, de-duplicated change summary for the table row:
 * - Strips redundant "(Beneficiary • CourseCode • Hours)" parentheticals already shown in TARGET / ENTITY
 * - Rounds raw floating-point currency/rate diffs cleanly via currency.ts helpers
 */
export function formatAuditRowSummary(log: AuditLog): string {
  const raw = String(log.summary || log.details?.change_summary || '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!raw) return '';

  const act = String(log.action_type || log.action || '')
    .trim()
    .toUpperCase();
  const targetNormalized = formatAuditTargetLabel(log).full.toLowerCase();

  let cleaned = raw;

  // For timesheet workflow & disbursal rows, remove duplicated beneficiary/course parenthetical already in TARGET / ENTITY
  if (
    log.entity_type === 'timesheet' ||
    act === 'MARK_PAID_DISBURSAL' ||
    act === 'PAYROLL_DISBURSED' ||
    act === 'STATUS_APPROVED' ||
    act === 'STATUS_REJECTED' ||
    act === 'DEAN_APPROVED' ||
    act === 'DEAN_REJECTED' ||
    act === 'REQUEST_SUBMITTED' ||
    act === 'REQUEST_RESUBMITTED'
  ) {
    // Strip trailing "(Name • COURSE • X.X hrs)" when target already shows the claim
    const hoursMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*hrs?\b/i);
    const hoursFromVals =
      log.new_values && typeof (log.new_values as Record<string, unknown>).hours === 'number'
        ? Number((log.new_values as Record<string, unknown>).hours)
        : log.details?.hours != null
        ? Number(log.details.hours)
        : hoursMatch
        ? Number(hoursMatch[1])
        : null;

    if (act === 'MARK_PAID_DISBURSAL' || act === 'PAYROLL_DISBURSED') {
      const nv = (log.new_values || {}) as Record<string, unknown>;
      const payoutRaw =
        nv.total_payout ?? nv.total_iqd ?? nv.payout_iqd ?? nv.gross_iqd ?? nv.amount_iqd ?? nv.cost_iqd ?? null;
      const payoutNum = payoutRaw != null ? Number(payoutRaw) : NaN;
      const extras: string[] = [];
      if (hoursFromVals && Number.isFinite(hoursFromVals)) {
        extras.push(`${hoursFromVals.toFixed(1)} hrs`);
      }
      if (Number.isFinite(payoutNum) && payoutNum > 0) {
        extras.push(`${Math.round(payoutNum).toLocaleString('en-US')} IQD`);
      }
      return extras.length > 0
        ? `Status: Approved → Paid | ${extras.join(' • ')}`
        : 'Status: Approved → Paid';
    }

    if (act === 'REQUEST_SUBMITTED') {
      const submittedForTarget =
        /^Submitted\s+[\d.]+\s*hrs?\s+for\s+/i.test(cleaned) &&
        targetNormalized.includes('(');
      if (submittedForTarget && hoursFromVals && Number.isFinite(hoursFromVals)) {
        return `New claim submitted | ${hoursFromVals.toFixed(1)} hrs`;
      }
    }

    // Remove redundant "(Name • CODE • X.X hrs)" from workflow transition sentences
    cleaned = cleaned.replace(/\s*\([^()]*•[^()]*\)/g, '').trim();
    cleaned = cleaned
      .replace(/^Coordinator Final Approval:\s*/i, 'Coordinator: ')
      .replace(/^Coordinator Rejection:\s*/i, 'Coordinator: ')
      .replace(/^Dean Endorsement:\s*/i, 'Dean: ')
      .replace(/^Dean Rejection:\s*/i, 'Dean: ')
      .replace(/^Request Resubmitted:\s*/i, 'Resubmitted: ')
      .replace(/\s*-\s*Reason:\s*No reason specified$/i, '');
  }

  return formatAuditCurrencyText(cleaned);
}

/**
 * Fetch filtered audit logs and mutually exclusive category counts from the backend API
 */
export async function fetchAuditLogs(
  params: AuditFilterParams = {}
): Promise<{ logs: AuditLog[]; metrics: AuditKpiMetrics; activeCycleRange?: string }> {
  try {
    const query = new URLSearchParams();
    if (params.category && params.category !== 'ALL') query.set('category', params.category);
    if (params.search) query.set('search', params.search);
    if (params.dateRange && params.dateRange !== 'all') query.set('dateRange', params.dateRange);

    const res = await fetch(`/api/admin/audit?${query.toString()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Pragma: 'no-cache' },
    });

    if (res.ok) {
      const json = await res.json();
      if (json.success) {
        return {
          logs: json.data || [],
          metrics: json.metrics || EMPTY_AUDIT_METRICS,
          activeCycleRange: json.activeCycleRange || undefined,
        };
      }
    }
    console.warn('[auditService] Non-ok response from /api/admin/audit:', res.status);
    return { logs: [], metrics: EMPTY_AUDIT_METRICS };
  } catch (err) {
    console.warn('[auditService] Error fetching audit logs:', err);
    return { logs: [], metrics: EMPTY_AUDIT_METRICS };
  }
}

/**
 * Resolves active logged-in actor from browser session or cookies if not explicitly passed
 */
export function resolveClientActor(actor?: {
  id?: string | null;
  name?: string;
  role?: string;
  email?: string | null;
}): {
  id: string | null;
  name: string;
  role: string;
  email: string | null;
} {
  if (actor?.name) {
    return {
      id: actor.id || null,
      name: actor.name,
      role: actor.role || 'SUPER_ADMIN',
      email: actor.email || null,
    };
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem('tius_session_cache_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        const u = parsed.simulatedUser || parsed.realUser;
        if (u && u.name) {
          return {
            id: u.id || null,
            name: u.name,
            role: parsed.role || u.role || 'SUPER_ADMIN',
            email: u.email || null,
          };
        }
      }
    } catch {}

    try {
      const cookieMatch =
        document.cookie.match(/tius_simulated_user=([^;]+)/) ||
        document.cookie.match(/tius_session=([^;]+)/);
      if (cookieMatch) {
        const decoded = cookieMatch[1].includes('%')
          ? decodeURIComponent(cookieMatch[1])
          : cookieMatch[1];
        const u = JSON.parse(decoded);
        if (u && u.name) {
          return {
            id: u.id || null,
            name: u.name,
            role: u.role || 'SUPER_ADMIN',
            email: u.email || null,
          };
        }
      }
    } catch {}
  }

  return {
    id: null,
    name: 'Administrator',
    role: 'SUPER_ADMIN',
    email: null,
  };
}

/**
 * Record a new audit log event to public.audit_logs via backend API
 */
export async function recordAuditLog(entry: {
  entity_type: string;
  entity_id: string;
  action: string;
  action_type?: string;
  category?: AuditCategory;
  actor_name?: string;
  actor_role?: UserRole | string;
  actor_id?: string | null;
  actor_email?: string | null;
  target_label?: string | null;
  summary?: string;
  old_values?: Record<string, any> | null;
  new_values?: Record<string, any> | null;
  details?: Record<string, any>;
}): Promise<boolean> {
  try {
    const actor = resolveClientActor({
      id: entry.actor_id,
      name: entry.actor_name,
      role: entry.actor_role,
      email: entry.actor_email,
    });

    const payload = {
      ...entry,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      actor_email: actor.email,
      action_type: entry.action_type || entry.action,
      summary: entry.summary || entry.details?.change_summary,
      target_label: entry.target_label || entry.details?.target_name,
    };
    const res = await fetch('/api/admin/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch (err) {
    console.warn('[auditService] Failed to record audit log:', err);
    return false;
  }
}

/**
 * Formats an ISO timestamp into a 2-line display:
 * Line 1: 'Oct 29, 2026'
 * Line 2: '16:16:04' (Monospace muted)
 */
export function formatAuditTimestamp(isoString: string): { date: string; time: string } {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) {
      return { date: '—', time: '—' };
    }

    const date = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });

    const time = d.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });

    return { date, time };
  } catch {
    return { date: '—', time: '—' };
  }
}

export interface EventTypeConfig {
  label: string;
  badgeClass: string;
  category: ExclusiveAuditCategory;
}

/**
 * Returns clean, formal institutional badge styles and labels for event types
 * (zero informal purple/indigo clutter — uses emerald, TIU burgundy, amber, rose, and neutral slate).
 */
export function getEventTypeConfig(action: string, entityType?: string): EventTypeConfig {
  const act = (action || '').toUpperCase();
  const category = getAuditCategory({ action: act, action_type: act, entity_type: entityType || '', category: 'ALL' });

  if (act === 'REQUEST_SUBMITTED' || act === 'SUBMIT') {
    return {
      label: 'REQUEST SUBMITTED',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 font-bold',
      category,
    };
  }

  if (act === 'REQUEST_RESUBMITTED') {
    return {
      label: 'RESUBMITTED',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
      category,
    };
  }

  if (act === 'DEAN_APPROVED') {
    return {
      label: 'DEAN ENDORSED',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
      category,
    };
  }

  if (act === 'DEAN_REJECTED') {
    return {
      label: 'DEAN REJECTED',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
      category,
    };
  }

  if (
    act === 'STATUS_APPROVED' ||
    act === 'APPROVE_REQUEST' ||
    act === 'BATCH_APPROVE_REQUEST'
  ) {
    return {
      label: 'STATUS APPROVED',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 font-bold',
      category,
    };
  }

  if (act === 'STATUS_REJECTED' || act === 'REJECT_REQUEST') {
    return {
      label: 'STATUS REJECTED',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
      category,
    };
  }

  if (act === 'MARK_PAID_DISBURSAL' || act === 'PAYROLL_DISBURSED') {
    return {
      label: 'PAYROLL DISBURSED',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-bold',
      category,
    };
  }

  if (
    act === 'CYCLE_UPDATED' ||
    act === 'PAYROLL_CYCLE_UPDATED' ||
    act === 'CYCLE_LOCK_CHANGED' ||
    act === 'BILLING_CYCLE_CLOSED'
  ) {
    const labelMap: Record<string, string> = {
      CYCLE_LOCK_CHANGED: 'CYCLE LOCKOUT',
      BILLING_CYCLE_CLOSED: 'CYCLE CLOSED',
    };
    return {
      label: labelMap[act] || 'CYCLE UPDATED',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
      category,
    };
  }

  if (act === 'USER_DELETED') {
    return {
      label: 'USER DELETED',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
      category,
    };
  }

  if (
    act === 'USER_GOVERNANCE_UPDATED' ||
    act === 'ROLE_UPDATED' ||
    act === 'USER_CREATED' ||
    act === 'PERMISSIONS_UPDATED' ||
    act === 'USER_OVERRIDE_UPDATED'
  ) {
    let label = 'GOVERNANCE UPDATED';
    if (act === 'PERMISSIONS_UPDATED') label = 'PERMISSIONS UPDATED';
    if (act === 'USER_OVERRIDE_UPDATED') label = 'OVERRIDE UPDATED';
    if (act === 'USER_CREATED') label = 'USER CREATED';

    return {
      label,
      badgeClass: 'bg-[#540225]/10 text-[#540225] border-[#540225]/20 font-bold',
      category,
    };
  }

  if (
    act === 'RATE_MODIFIED' ||
    act === 'RATE_UPDATED' ||
    act === 'RATE_CREATED' ||
    act === 'RATE_DELETED' ||
    act === 'EXCHANGE_RATE_UPDATED'
  ) {
    return {
      label: act === 'EXCHANGE_RATE_UPDATED' ? 'EXCHANGE RATE' : 'RATE MODIFIED',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200 font-bold',
      category,
    };
  }

  if (act.includes('STRUCTURE') || act === 'BATCH_IMPORT_EXECUTED') {
    return {
      label: act === 'BATCH_IMPORT_EXECUTED' ? 'BATCH IMPORT' : 'STRUCTURE UPDATED',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 font-bold',
      category,
    };
  }

  return {
    label: action.replace(/_/g, ' '),
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 font-bold',
    category,
  };
}

/**
 * Returns clean formal neutral/burgundy role pill styling for the PERFORMED BY column
 */
export function getActorRoleBadgeClass(role: string): string {
  const r = (role || '').toUpperCase();
  if (r.includes('SUPER_ADMIN')) {
    return 'bg-[#540225]/10 text-[#540225] border border-[#540225]/20';
  }
  if (r.includes('ACCOUNTANT') || r.includes('FINANCE')) {
    return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
  }
  return 'bg-slate-100 text-slate-700 border border-slate-200';
}

/**
 * Export filtered & sorted audit rows to a compliance CSV file (TIU_Audit_Trail_YYYY-MM-DD.csv)
 */
export function exportAuditLogsToCsv(logs: AuditLog[], scopeSuffix = ''): void {
  if (!logs || logs.length === 0) {
    return;
  }

  const todayIso = new Date().toISOString().split('T')[0];
  const cleanSuffix = scopeSuffix ? `_${scopeSuffix.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
  const filename = `TIU_Audit_Trail${cleanSuffix}_${todayIso}.csv`;

  const headers = [
    'Log ID',
    'Date',
    'Time',
    'Performed By (Actor)',
    'Actor Role',
    'Actor ID',
    'Event Type',
    'Category',
    'Target / Entity',
    'Entity Type',
    'Entity ID',
    'Change Summary',
    'Previous Values',
    'New Values',
  ];

  const escapeCsv = (val: any) => {
    if (val === null || val === undefined) return '""';
    const s = typeof val === 'object' ? JSON.stringify(val) : String(val);
    return `"${s.replace(/"/g, '""')}"`;
  };

  const rows = logs.map((l) => {
    const { date, time } = formatAuditTimestamp(l.created_at);
    const cat = getAuditCategory(l);
    const target = formatAuditTargetLabel(l).display;
    const summary = formatAuditRowSummary(l);
    return [
      escapeCsv(l.id),
      escapeCsv(date),
      escapeCsv(time),
      escapeCsv(l.actor_name),
      escapeCsv(formatActorRoleLabel(l.actor_role)),
      escapeCsv(l.actor_id || ''),
      escapeCsv(getEventTypeConfig(l.action, l.entity_type).label),
      escapeCsv(cat),
      escapeCsv(target),
      escapeCsv(l.entity_type),
      escapeCsv(l.entity_id),
      escapeCsv(summary),
      escapeCsv(l.old_values || l.details?.old_values ? JSON.stringify(l.old_values || l.details?.old_values) : ''),
      escapeCsv(l.new_values || l.details?.new_values ? JSON.stringify(l.new_values || l.details?.new_values) : ''),
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
