import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { AuditCategory, AuditKpiMetrics, AuditLog } from '@/types/database';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { getAuditCategory } from '@/lib/services/auditService';
import {
  getActiveTIUPayrollCycle,
  formatTIUCycleDateRange,
  normalizeToBaghdadDateOnly,
} from '@/lib/utils';
import {
  hasEffectivePermission,
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const isAuthorized =
      session.user.roles.includes('SUPER_ADMIN') ||
      session.user.roles.includes('IT_ADMIN') ||
      hasEffectivePermission(session, 'can_audit_logs');

    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Audit log access requires administrator or audit permission.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const supabaseAdmin = createAdminClient();
    const searchParams = request.nextUrl.searchParams;

    const categoryParam = (searchParams.get('category') || 'ALL').toUpperCase() as AuditCategory;
    const searchParam = (searchParams.get('search') || '').trim().toLowerCase();
    const dateRangeParam = (searchParams.get('dateRange') || 'all').toLowerCase();

    // 1. Fetch real audit logs + active payroll cycle settings concurrently
    const [{ data: dbLogsRaw, error: dbLogsError }, { data: payrollRaw }] = await Promise.all([
      supabaseAdmin
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false }),
      supabaseAdmin.from('payroll_settings').select('start_date, end_date, auto_lock').limit(1),
    ]);

    if (dbLogsError) {
      console.error('[API /api/admin/audit] Error fetching audit_logs:', dbLogsError.message);
      return NextResponse.json(
        { success: false, error: dbLogsError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // Resolve active TIU billing cycle boundaries for the "Active Cycle" date preset
    const activeDefault = getActiveTIUPayrollCycle(new Date());
    const payrollObj = Array.isArray(payrollRaw) ? payrollRaw[0] : payrollRaw;
    const rawStart = payrollObj?.auto_lock
      ? activeDefault.startDate
      : payrollObj?.start_date || activeDefault.startDate;
    const rawEnd = payrollObj?.auto_lock
      ? activeDefault.endDate
      : payrollObj?.end_date || activeDefault.endDate;
    const activeCycleStart = normalizeToBaghdadDateOnly(rawStart) || activeDefault.startDate;
    const activeCycleEnd = normalizeToBaghdadDateOnly(rawEnd) || activeDefault.endDate;
    const activeCycleRange = formatTIUCycleDateRange(activeCycleStart, activeCycleEnd);

    const allLogs: AuditLog[] = (dbLogsRaw || []).map((row) => {
      const action = row.action_type || row.action || 'ACTIVITY';
      const entityType = row.entity_type || 'system';
      // Strictly mutually exclusive deterministic classification
      const category = getAuditCategory({
        action,
        action_type: action,
        entity_type: entityType,
        category: row.category,
      });
      const targetName =
        row.target_label ||
        row.details?.target_name ||
        row.details?.course_code ||
        entityType;
      const summary = row.summary || row.details?.change_summary || '';
      const oldVals =
        row.old_values && Object.keys(row.old_values).length > 0
          ? row.old_values
          : row.details?.old_values || null;
      const newVals =
        row.new_values && Object.keys(row.new_values).length > 0
          ? row.new_values
          : row.details?.new_values || null;

      return {
        id: String(row.id),
        created_at: row.created_at || new Date().toISOString(),
        action,
        action_type: action,
        category,
        actor_id: row.actor_id || null,
        actor_name: row.actor_name || 'System Administrator',
        actor_email: row.actor_email || null,
        actor_role: row.actor_role || 'SUPER_ADMIN',
        entity_type: entityType,
        entity_id: String(row.entity_id || ''),
        target_label: targetName,
        summary,
        old_values: oldVals,
        new_values: newVals,
        details: {
          ...(row.details || {}),
          target_name: targetName,
          change_summary: summary,
          old_values: oldVals,
          new_values: newVals,
        },
      };
    });

    // 2. Apply Date Range and Search filters FIRST so category tab counts dynamically reflect active filters
    let scopedLogs = allLogs;

    if (dateRangeParam !== 'all') {
      if (dateRangeParam === 'active_cycle') {
        scopedLogs = scopedLogs.filter((l) => {
          const logDate = normalizeToBaghdadDateOnly(l.created_at);
          return Boolean(logDate && logDate >= activeCycleStart && logDate <= activeCycleEnd);
        });
      } else {
        const now = Date.now();
        let cutoffTime = 0;
        if (dateRangeParam === 'today') {
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);
          cutoffTime = todayStart.getTime();
        } else if (dateRangeParam === '7d') {
          cutoffTime = now - 7 * 24 * 60 * 60 * 1000;
        } else if (dateRangeParam === '30d') {
          cutoffTime = now - 30 * 24 * 60 * 60 * 1000;
        }

        if (cutoffTime > 0) {
          scopedLogs = scopedLogs.filter((l) => new Date(l.created_at).getTime() >= cutoffTime);
        }
      }
    }

    if (searchParam) {
      scopedLogs = scopedLogs.filter((l) => {
        const actorName = String(l.actor_name || '').toLowerCase();
        const actorEmail = String(l.actor_email || '').toLowerCase();
        const actorRole = String(l.actor_role || '').toLowerCase();
        const action = String(l.action || '').toLowerCase();
        const targetLabel = String(l.target_label || l.details?.target_name || '').toLowerCase();
        const summary = String(l.summary || l.details?.change_summary || '').toLowerCase();
        const entityId = String(l.entity_id || '').toLowerCase();
        const entityType = String(l.entity_type || '').toLowerCase();

        return (
          actorName.includes(searchParam) ||
          actorEmail.includes(searchParam) ||
          actorRole.includes(searchParam) ||
          action.includes(searchParam) ||
          targetLabel.includes(searchParam) ||
          summary.includes(searchParam) ||
          entityId.includes(searchParam) ||
          entityType.includes(searchParam)
        );
      });
    }

    // 3. Compute strictly mutually exclusive category counts across the date+search scoped dataset
    //    Guarantees: workflowDecisions + roleModifications + financialChanges + structureChanges === totalEvents
    let workflowDecisions = 0;
    let roleModifications = 0;
    let financialChanges = 0;
    let structureChanges = 0;

    for (const l of scopedLogs) {
      if (l.category === 'WORKFLOW') workflowDecisions++;
      else if (l.category === 'GOVERNANCE') roleModifications++;
      else if (l.category === 'FINANCE') financialChanges++;
      else structureChanges++;
    }

    const metrics: AuditKpiMetrics = {
      totalEvents: scopedLogs.length,
      workflowDecisions,
      roleModifications,
      financialChanges,
      structureChanges,
    };

    // 4. Filter by Category Tab
    const filteredLogs =
      categoryParam !== 'ALL'
        ? scopedLogs.filter((l) => l.category === categoryParam)
        : scopedLogs;

    return NextResponse.json(
      {
        success: true,
        data: filteredLogs,
        metrics,
        totalCount: filteredLogs.length,
        activeCycleRange,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/admin/audit] Server Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { session } = auth;
    const body = await request.json();

    const {
      action_type,
      action,
      category,
      entity_type,
      entity_id,
      target_label,
      summary,
      old_values,
      new_values,
      details,
    } = body;

    const resolvedAction = action_type || action;
    const resolvedSummary = summary || details?.change_summary || `${resolvedAction} on ${entity_type}`;

    if (!entity_type || !entity_id || !resolvedAction) {
      return NextResponse.json(
        { success: false, error: 'Missing required audit log parameters (entity_type, entity_id, action)' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const inserted = await logAuditEvent({
      action_type: resolvedAction,
      category,
      entity_type,
      entity_id,
      actor_id: session.user.id,
      actor_name: session.user.name,
      actor_email: session.user.email || null,
      actor_role: session.user.role,
      target_label: target_label || details?.target_name || null,
      summary: resolvedSummary,
      old_values: old_values || details?.old_values || {},
      new_values: new_values || details?.new_values || {},
      details: details || {},
    });

    if (!inserted) {
      return NextResponse.json(
        { success: false, error: 'Failed to record audit event in database' },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, data: inserted },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[API /api/admin/audit POST] Exception:', msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
