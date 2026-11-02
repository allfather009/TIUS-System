import { createAdminClient } from '@/lib/supabase/admin';
import { AuditCategory, AuditLog, UserRole } from '@/types/database';

export interface LogAuditEventParams {
  action_type: string;
  category?: AuditCategory;
  entity_type: string;
  entity_id: string;
  actor_id?: string | null;
  actor_name: string;
  actor_email?: string | null;
  actor_role: UserRole | string;
  target_label?: string | null;
  summary: string;
  old_values?: Record<string, any> | null;
  new_values?: Record<string, any> | null;
  details?: Record<string, any> | null;
}

export function categorizeAction(action: string, entityType?: string): AuditCategory {
  const act = (action || '').toUpperCase();
  const ent = (entityType || '').toUpperCase();

  if (
    act.includes('SUBMIT') ||
    act.includes('APPROV') ||
    act.includes('REJECT') ||
    act.includes('DISBURSAL') ||
    act.includes('TIMESHEET') ||
    ent === 'TIMESHEET' ||
    ent === 'REQUEST'
  ) {
    return 'WORKFLOW';
  }
  if (
    act.includes('GOVERNANCE') ||
    act.includes('ROLE') ||
    act.includes('CAP') ||
    act.includes('USER') ||
    act.includes('PERMISSION') ||
    ent === 'USER'
  ) {
    return 'GOVERNANCE';
  }
  if (
    act.includes('RATE') ||
    act.includes('EXCHANGE') ||
    act.includes('CURRENCY') ||
    act.includes('FINANCE') ||
    act.includes('PAYROLL') ||
    ent === 'ACADEMIC_RATE' ||
    ent === 'SYSTEM_SETTING'
  ) {
    return 'FINANCE';
  }
  if (
    act.includes('STRUCTURE') ||
    act.includes('FACULTY') ||
    act.includes('DEPARTMENT') ||
    act.includes('STAGE') ||
    act.includes('COURSE') ||
    ent === 'FACULTY' ||
    ent === 'DEPARTMENT' ||
    ent === 'STAGE' ||
    ent === 'COURSE'
  ) {
    return 'STRUCTURE';
  }
  return 'WORKFLOW';
}

/**
 * Reliable server-side helper using createAdminClient to bypass RLS and record
 * real audit events directly into public.audit_logs.
 */
export async function logAuditEvent(params: LogAuditEventParams): Promise<AuditLog | null> {
  try {
    const supabaseAdmin = createAdminClient();
    const nowIso = new Date().toISOString();
    const category = params.category || categorizeAction(params.action_type, params.entity_type);

    const mergedDetails = {
      ...(params.details || {}),
      target_name: params.target_label || params.details?.target_name,
      change_summary: params.summary || params.details?.change_summary,
      old_values: params.old_values || params.details?.old_values || {},
      new_values: params.new_values || params.details?.new_values || {},
    };

    // Validate actor_id against foreign key to avoid constraint failure
    let resolvedActorId: string | null = null;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (params.actor_id && uuidRegex.test(params.actor_id)) {
      const { data: userExists } = await supabaseAdmin
        .from('users')
        .select('id')
        .eq('id', params.actor_id)
        .maybeSingle();
      if (userExists) {
        resolvedActorId = userExists.id;
      }
    }

    const recordToInsert = {
      action_type: params.action_type,
      action: params.action_type,
      category,
      entity_type: params.entity_type,
      entity_id: String(params.entity_id),
      actor_id: resolvedActorId,
      actor_name: params.actor_name,
      actor_email: params.actor_email || null,
      actor_role: params.actor_role,
      target_label: params.target_label || null,
      summary: params.summary,
      old_values: params.old_values || {},
      new_values: params.new_values || {},
      details: mergedDetails,
      created_at: nowIso,
    };

    const { data, error } = await supabaseAdmin
      .from('audit_logs')
      .insert([recordToInsert])
      .select('*')
      .maybeSingle();

    if (error) {
      console.error('[logAuditEvent] Database insert error:', error.message, error.details);
      return null;
    }

    return data as AuditLog;
  } catch (err) {
    console.error('[logAuditEvent] Exception during audit log recording:', err);
    return null;
  }
}
