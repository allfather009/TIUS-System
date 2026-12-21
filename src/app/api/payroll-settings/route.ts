import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { PayrollSettings } from '@/types/database';
import { logAuditEvent } from '@/lib/services/serverAuditService';
import { ensureActiveCycleAndExpirePending } from '@/lib/services/serverBillingCycleService';
import {
  NO_CACHE_HEADERS,
  requireAuthenticatedSession,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }

    const admin = createAdminClient();
    const synced = await ensureActiveCycleAndExpirePending(admin);

    return NextResponse.json(
      {
        success: true,
        data: {
          ...synced.settings,
          auto_lock: true,
          active_cycle: synced.activeCycleRow,
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if (!auth.ok) {
      return auth.response;
    }
    const { session } = auth;

    const rolesAsStrings = session.user.roles as string[];
    const isAllowed =
      rolesAsStrings.includes('SUPER_ADMIN') ||
      rolesAsStrings.includes('ACCOUNTANT') ||
      rolesAsStrings.includes('FINANCE') ||
      session.user.custom_permissions?.can_lock_cycles === true;

    if (!isAllowed) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: Only authorized Finance Officers (Accountants), Super Administrators, or users explicitly granted cycle lock permission can lock or unlock the active billing cycle.',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid request body' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request body' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const body = rawBody as Partial<PayrollSettings>;
    if (body.is_locked !== undefined && typeof body.is_locked !== 'boolean') {
      return NextResponse.json(
        { success: false, error: 'Invalid request body: is_locked must be a boolean' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const admin = createAdminClient();
    const actorId = session.user.id;
    const actorName = session.user.name || 'Finance Officer';
    const actorEmail = session.user.email || null;
    const actorRole = session.user.roles.join(' + ') || session.user.role;

    // 1. Ensure automatic cycle & expiration sync runs before persisting emergency freeze flag
    const synced = await ensureActiveCycleAndExpirePending(admin);
    const prevLocked = synced.settings.is_locked;
    const nextLocked = typeof body.is_locked === 'boolean' ? body.is_locked : prevLocked;
    const nowIso = new Date().toISOString();

    // 2. Persist ONLY is_locked on payroll_settings; ignore client-supplied dates, auto_lock, auto_cycle_day, active_cycle_id
    const { data: updatedRow, error: updateErr } = await admin
      .from('payroll_settings')
      .update({
        is_locked: nextLocked,
        auto_lock: true,
        start_date: synced.activeCycle.startDate,
        end_date: synced.activeCycle.endDate,
        cycle_name: synced.activeCycle.label,
        active_cycle_id: synced.activeCycleRow.id,
        updated_at: nowIso,
      })
      .eq('id', synced.settings.id)
      .select('*')
      .single();

    if (updateErr) {
      return NextResponse.json(
        { success: false, error: updateErr.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 3. Audit log when lock state actually changes
    if (prevLocked !== nextLocked) {
      const summary = nextLocked
        ? `Payroll Cycle Locked (Global Submission Freeze): ${synced.activeCycle.rangeLabel}`
        : `Payroll Cycle Unlocked for Operations: ${synced.activeCycle.rangeLabel}`;

      try {
        await logAuditEvent({
          action_type: 'CYCLE_LOCK_CHANGED',
          category: 'FINANCE',
          entity_type: 'payroll_cycle',
          entity_id: String(updatedRow.id || synced.settings.id),
          actor_id: actorId,
          actor_name: actorName,
          actor_email: actorEmail,
          actor_role: actorRole,
          target_label: 'University Payroll Cycle',
          summary,
          old_values: { is_locked: prevLocked },
          new_values: { is_locked: nextLocked },
        });
      } catch (auditErr) {
        console.warn('[API /api/payroll-settings] Audit log notice:', auditErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          ...updatedRow,
          auto_lock: true,
          active_cycle: synced.activeCycleRow,
        },
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
