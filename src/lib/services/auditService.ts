import { AuditCategory, AuditFilterParams, AuditKpiMetrics, AuditLog, UserRole } from '@/types/database';

export const EMPTY_AUDIT_METRICS: AuditKpiMetrics = {
  totalEvents: 0,
  workflowDecisions: 0,
  roleModifications: 0,
  financialChanges: 0,
};

/**
 * Fetch filtered audit logs and executive KPI metrics from the backend API
 */
export async function fetchAuditLogs(
  params: AuditFilterParams = {}
): Promise<{ logs: AuditLog[]; metrics: AuditKpiMetrics }> {
  try {
    const query = new URLSearchParams();
    if (params.category && params.category !== 'ALL') query.set('category', params.category);
    if (params.search) query.set('search', params.search);
    if (params.dateRange && params.dateRange !== 'all') query.set('dateRange', params.dateRange);

    const res = await fetch(`/api/admin/audit?${query.toString()}`, {
      cache: 'no-store',
      headers: { Pragma: 'no-cache' },
    });

    if (res.ok) {
      const json = await res.json();
      if (json.success) {
        return {
          logs: json.data || [],
          metrics: json.metrics || EMPTY_AUDIT_METRICS,
        };
      }
    }
    console.error('[auditService] Non-ok response from /api/admin/audit:', res.status);
    return { logs: [], metrics: EMPTY_AUDIT_METRICS };
  } catch (err) {
    console.error('[auditService] Error fetching audit logs:', err);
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
  category: AuditCategory;
}

/**
 * Returns clean semantic badge styles and labels for event types
 */
export function getEventTypeConfig(action: string): EventTypeConfig {
  const act = (action || '').toUpperCase();

  if (act === 'REQUEST_SUBMITTED' || act === 'SUBMIT') {
    return {
      label: 'REQUEST SUBMITTED',
      badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/90 font-bold',
      category: 'WORKFLOW',
    };
  }

  if (
    act === 'STATUS_APPROVED' ||
    act === 'APPROVE_REQUEST' ||
    act === 'BATCH_APPROVE_REQUEST'
  ) {
    return {
      label: 'STATUS APPROVED',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/90 font-bold',
      category: 'WORKFLOW',
    };
  }

  if (act === 'STATUS_REJECTED' || act === 'REJECT_REQUEST') {
    return {
      label: 'STATUS REJECTED',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/90 font-bold',
      category: 'WORKFLOW',
    };
  }

  if (act === 'MARK_PAID_DISBURSAL' || act === 'PAYROLL_DISBURSED') {
    return {
      label: 'PAYROLL DISBURSED',
      badgeClass: 'bg-purple-50 text-purple-800 border-purple-200/90 font-bold',
      category: 'FINANCE',
    };
  }

  if (act === 'CYCLE_UPDATED' || act === 'PAYROLL_CYCLE_UPDATED') {
    return {
      label: 'CYCLE UPDATED',
      badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-200/90 font-bold',
      category: 'FINANCE',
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

    return {
      label,
      badgeClass: 'bg-[#540225]/10 text-[#540225] border-[#540225]/25 font-bold',
      category: 'GOVERNANCE',
    };
  }

  if (act === 'RATE_MODIFIED' || act === 'RATE_UPDATED' || act === 'EXCHANGE_RATE_UPDATED') {
    return {
      label: 'RATE MODIFIED',
      badgeClass: 'bg-amber-50 text-amber-900 border-amber-200/90 font-bold',
      category: 'FINANCE',
    };
  }

  if (act.includes('STRUCTURE')) {
    return {
      label: 'STRUCTURE UPDATED',
      badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/90 font-bold',
      category: 'STRUCTURE',
    };
  }

  return {
    label: action.replace(/_/g, ' '),
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200/90 font-bold',
    category: 'WORKFLOW',
  };
}

/**
 * Returns role badge styling for the PERFORMED BY column
 */
export function getActorRoleBadgeClass(role: string): string {
  const r = (role || '').toUpperCase();
  if (r === 'SUPER_ADMIN') return 'bg-[#540225] text-white';
  if (r === 'IT_ADMIN') return 'bg-cyan-700 text-white';
  if (r === 'COORDINATOR') return 'bg-blue-600 text-white';
  if (r === 'HOD') return 'bg-purple-700 text-white';
  if (r === 'ACCOUNTANT' || r === 'FINANCE') return 'bg-emerald-700 text-white';
  if (r === 'DEAN' || r === 'VICE_DEAN') return 'bg-indigo-700 text-white';
  return 'bg-slate-600 text-white';
}

/**
 * Export filtered audit rows to a compliance CSV file (TIU_Audit_Trail_YYYY-MM-DD.csv)
 */
export function exportAuditLogsToCsv(logs: AuditLog[]): void {
  if (!logs || logs.length === 0) {
    alert('No audit logs available to export for the selected filter.');
    return;
  }

  const todayIso = new Date().toISOString().split('T')[0];
  const filename = `TIU_Audit_Trail_${todayIso}.csv`;

  const headers = [
    'Log ID',
    'Date',
    'Time (UTC)',
    'Performed By (Actor)',
    'Actor Role',
    'Actor ID',
    'Event Action',
    'Category',
    'Target Entity / Subject',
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
    return [
      escapeCsv(l.id),
      escapeCsv(date),
      escapeCsv(time),
      escapeCsv(l.actor_name),
      escapeCsv(l.actor_role),
      escapeCsv(l.actor_id || ''),
      escapeCsv(l.action),
      escapeCsv(l.category || ''),
      escapeCsv(l.details?.target_name || l.details?.course_code || ''),
      escapeCsv(l.entity_type),
      escapeCsv(l.entity_id),
      escapeCsv(l.details?.change_summary || ''),
      escapeCsv(l.details?.old_values ? JSON.stringify(l.details.old_values) : ''),
      escapeCsv(l.details?.new_values ? JSON.stringify(l.details.new_values) : ''),
    ].join(',');
  });

  const csvContent = [headers.join(','), ...rows].join('\r\n');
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
