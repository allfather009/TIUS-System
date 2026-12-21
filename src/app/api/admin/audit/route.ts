import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { AuditCategory, AuditKpiMetrics, AuditLog } from '@/types/database';
import { categorizeAction, logAuditEvent } from '@/lib/services/serverAuditService';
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

    // 1. Fetch 100% REAL audit logs strictly and exclusively from Supabase public.audit_logs
    const { data: dbLogsRaw, error: dbLogsError } = await supabaseAdmin
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false });

    if (dbLogsError) {
      console.error('[API /api/admin/audit] Error fetching audit_logs:', dbLogsError.message);
      return NextResponse.json(
        { success: false, error: dbLogsError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const allLogs: AuditLog[] = (dbLogsRaw || []).map((row) => {
      const action = row.action_type || row.action || 'ACTIVITY';
      const category = (row.category || categorizeAction(action, row.entity_type)) as AuditCategory;
      const targetName =
        row.target_label ||
        row.details?.target_name ||
        row.details?.course_code ||
        row.entity_type;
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
        entity_type: row.entity_type || 'system',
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

    // 2. Compute High-Level Audit KPI Metrics across REAL public.audit_logs records
    const metrics: AuditKpiMetrics = {
      totalEvents: allLogs.length,
      workflowDecisions: allLogs.filter((l) => {
        const act = l.action.toUpperCase();
        return (
          l.category === 'WORKFLOW' ||
          act === 'STATUS_APPROVED' ||
          act === 'STATUS_REJECTED' ||
          act === 'APPROVE_REQUEST' ||
          act === 'BATCH_APPROVE_REQUEST' ||
          act === 'REJECT_REQUEST' ||
          act === 'REQUEST_SUBMITTED' ||
          act === 'MARK_PAID_DISBURSAL'
        );
      }).length,
      roleModifications: allLogs.filter((l) => {
        const act = l.action.toUpperCase();
        return (
          l.category === 'GOVERNANCE' ||
          act.includes('GOVERNANCE') ||
          act.includes('ROLE') ||
          act.includes('USER') ||
          act.includes('PERMISSION') ||
          act.includes('CAP')
        );
      }).length,
      financialChanges: allLogs.filter((l) => {
        const act = l.action.toUpperCase();
        return (
          l.category === 'FINANCE' ||
          act.includes('RATE') ||
          act.includes('EXCHANGE') ||
          act.includes('CURRENCY') ||
          act === 'MARK_PAID_DISBURSAL'
        );
      }).length,
    };

    // 3. Apply Filters
    let filteredLogs = allLogs;

    // Filter by Category
    if (categoryParam !== 'ALL') {
      filteredLogs = filteredLogs.filter((l) => l.category === categoryParam);
    }

    // Filter by Date Range
    if (dateRangeParam !== 'all') {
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
        filteredLogs = filteredLogs.filter((l) => new Date(l.created_at).getTime() >= cutoffTime);
      }
    }

    // Filter by Search Query
    if (searchParam) {
      filteredLogs = filteredLogs.filter((l) => {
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

    return NextResponse.json(
      {
        success: true,
        data: filteredLogs,
        metrics,
        totalCount: filteredLogs.length,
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
